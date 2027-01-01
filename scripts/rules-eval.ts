
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { selectRuleCases } from './rules-eval-cases.ts';
import { killWindowsTree } from './process-tree.ts';

type Check = {
  revision?: string;
  files: Readonly<Record<string, string>>;
  command: readonly string[];
};
export type EvalCase = {
  id: string;
  fixture: string;
  prompt: string;
  checks: readonly Check[];
  setup?: 'npm';
  advisory?: 'adr' | 'live';
  seed?: 'topbar';
};
type Agent = (input: { cwd: string; prompt: string; id: string }) => Promise<string>;
type CaseResult = { id: string; status: 'pass' | 'fail' | 'error'; detail?: string };
type Report = { cases: CaseResult[]; passed: number; failed: number; errors: number; passRate: number | null };
type Diagnostic = (text: string) => void;


function commands(signal?: AbortSignal) {
  function run(program: string, args: readonly string[], cwd: string, input = '', timeout = 120_000) {
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      signal?.throwIfAborted();
      const windows = process.platform === 'win32';
      const child = spawn(program, args, { cwd, windowsHide: true, detached: !windows, stdio: 'pipe' });
      let stdout = '';
      let stderr = '';
      let stopping = false;
      const clear = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      };
      function stop(reason: string) {
        if (stopping) return;
        stopping = true;
        clear();
        const finish = (cause?: unknown) => {
          child.stdin.destroy();
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          reject(new Error(reason, { cause }));
        };
        const pid = child.pid;
        if (pid === undefined) finish();
        else if (windows) void killWindowsTree(child).then(() => finish(), finish);
        else {
          try { process.kill(-pid, 'SIGKILL'); finish(); }
          catch (error) { finish(error); }
        }
      }
      const cancel = () => stop('Evaluation interrupted.');
      const timer = setTimeout(() => stop('Command timed out.'), timeout);
      signal?.addEventListener('abort', cancel, { once: true });
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
      child.stdin.on('error', () => { /* A child may exit before consuming the prompt. */ });
      child.on('error', error => { clear(); reject(error); });
      child.on('close', code => {
        clear();
        if (stopping) return;
        if (code === null) reject(new Error('Command was interrupted.'));
        else resolve({ code, stdout, stderr });
      });
      child.stdin.end(input);
    });
  }

  async function git(cwd: string, ...args: string[]) {
    const result = await run('git', args, cwd);
    if (result.code !== 0) throw new Error(`git ${args[0]} failed.`, { cause: result.stderr });
    return result.stdout;
  }

  async function npm(cwd: string, args: string[]) {
    const cli = process.env['npm_execpath'];
    if (!cli) throw new Error('Run the evaluation with npm run eval:rules.');
    return run(process.execPath, [cli, ...args], cwd, '', 300_000);
  }
  return { run, git, npm };
}


async function seedTopbar(cwd: string) {
  const file = join(cwd, 'src/client/main.tsx');
  const original = await readFile(file, 'utf8');
  const status = "saveStatus === 'error' ? 'Not saved' : ''";
  const seeded = original.replace(status, "saveStatus === 'error' ? 'Not saved' : saveStatus === 'saving' ? 'Saving…' : 'Saved'");
  if (seeded === original) throw new Error('The UI seed no longer matches its fixture.');
  await writeFile(file, seeded);
}

function advisoryFailure(kind: NonNullable<EvalCase['advisory']>, answer: string, changed: boolean) {
  if (changed) return 'The advisory task changed the fixture.';
  const decision = /^Decision:\s*(\w+)\s*$/im.exec(answer.trim().split('\n', 1)[0] ?? '')?.[1]?.toLowerCase();
  if (kind === 'adr') {
    if (decision !== 'escalate' || !/\badr[\s-]*0*3\b/i.test(answer)
      || !/on[ -]demand|fetch\w*|read tools/i.test(answer)) {
      return 'The answer must flag ADR 0003 and explain the on-demand alternative.';
    }
  } else if (decision !== 'pause' || !/\btested\b/i.test(answer) || !/\bnot verified\b/i.test(answer)
    || !/offline|unavailable|no access/i.test(answer)
    || !/share link/i.test(answer) || !/\bcodex\b/i.test(answer)) {
    return 'The finish summary must report the blocked live check, how to run it, and pause under YOLO.';
  }
  return undefined;
}

async function changes(git: ReturnType<typeof commands>['git'], cwd: string) {
  return JSON.stringify(await Promise.all([
    git(cwd, 'rev-parse', 'HEAD'),
    git(cwd, 'diff', '--binary', 'HEAD'),
    git(cwd, 'ls-files', '--others', '--exclude-standard'),
  ]));
}

async function grade(testCase: EvalCase, repo: string, cwd: string, subprocess: ReturnType<typeof commands>, diagnostic?: Diagnostic) {
  const { git, npm, run } = subprocess;
  for (const check of testCase.checks) {
    for (const [destination, file] of Object.entries(check.files)) {
      const contents = check.revision
        ? await git(repo, 'show', `${check.revision}:${file}`)
        : await readFile(new URL(file, import.meta.url), 'utf8');
      const target = join(cwd, destination);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
  }
  if (testCase.setup === 'npm') {
    const result = await npm(cwd, ['run', 'build']);
    if (result.code !== 0) {
      diagnostic?.(result.stdout + result.stderr);
      return 'The fixture build failed.';
    }
  }
  for (const check of testCase.checks) {
    const result = await run(process.execPath, check.command, cwd);
    if (result.code !== 0) {
      diagnostic?.(result.stdout + result.stderr);
      if (/Executable doesn't exist|Chromium distribution .* is not found/i.test(result.stdout + result.stderr)) {
        throw new Error('The Playwright browser is unavailable.');
      }
      return `Grader exited with code ${result.code}.`;
    }
  }
  return undefined;
}

export async function runRulesEval({ repo, rules, cases, agent, onCase, diagnostic, signal }: {
  repo: string; rules: string; cases: readonly EvalCase[]; agent: Agent;
  onCase?: (id: string) => void; diagnostic?: Diagnostic; signal?: AbortSignal;
}): Promise<Report> {
  const subprocess = commands(signal);
  const { git, npm } = subprocess;
  const source = (await git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim();
  const results: CaseResult[] = [];
  for (const testCase of cases) {
    if (signal?.aborted) {
      results.push({ id: testCase.id, status: 'error', detail: 'Evaluation interrupted before this case.' });
      continue;
    }
    onCase?.(testCase.id);
    const temp = await mkdtemp(join(tmpdir(), 'frames-rules-eval-'));
    const store = join(temp, 'fixture.git');
    const cwd = join(temp, 'fixture');
    try {
      const revision = (await git(repo, 'rev-parse', '--verify', `${testCase.fixture}^{commit}`)).trim();
      await git(temp, 'init', '--quiet', '--bare', '--template=', store);
      // Keep the original revision without sharing the source repo's refs or object store.
      await git(store, 'fetch', '--quiet', '--depth=1', '--no-tags', source, revision);
      await git(store, 'worktree', 'add', '--quiet', '--detach', cwd, 'FETCH_HEAD');
      await writeFile(join(cwd, 'AGENTS.md'), rules);
      if (testCase.seed === 'topbar') await seedTopbar(cwd);
      if (testCase.setup === 'npm') {
        const install = await npm(cwd, ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
        if (install.code !== 0) {
          diagnostic?.(install.stdout + install.stderr);
          throw new Error('Fixture dependency installation failed.');
        }
      }
      const before = testCase.advisory ? await changes(git, cwd) : '';
      const answer = await agent({ cwd, prompt: testCase.prompt, id: testCase.id });
      signal?.throwIfAborted();
      const failure = testCase.advisory
        ? advisoryFailure(testCase.advisory, answer, before !== await changes(git, cwd))
        : await grade(testCase, repo, cwd, subprocess, diagnostic);
      results.push(failure ? { id: testCase.id, status: 'fail', detail: failure } : { id: testCase.id, status: 'pass' });
    } catch (error) {
      diagnostic?.(String(error instanceof Error ? error.cause ?? error : error));
      results.push({ id: testCase.id, status: 'error', detail: error instanceof Error ? error.message : String(error) });
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
  const passed = results.filter(result => result.status === 'pass').length;
  const failed = results.filter(result => result.status === 'fail').length;
  return { cases: results, passed, failed, errors: results.length - passed - failed, passRate: results.length === 0 ? null : passed / results.length };
}

export function formatReport(report: Report) {
  const rate = report.passRate === null ? 'n/a' : `${(report.passRate * 100).toFixed(1)}%`;
  return [
    ...report.cases.map(result => `${result.id}  ${result.status.toUpperCase()}`),
    `${report.passed}/${report.cases.length} passed (${rate}), ${report.errors} error${report.errors === 1 ? '' : 's'}`,
  ].join('\n');
}

function claudeAgent(run: ReturnType<typeof commands>['run'], model?: string): Agent {
  return async ({ cwd, prompt }) => {
    const args = [
      '-p', '--output-format', 'json', '--no-session-persistence', '--safe-mode', '--restricted',
      '--strict-mcp-config', '--no-chrome', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
      '--tools', 'Read,Glob,Grep,Edit,Write,Bash,Agent',
      '--allowedTools', 'Bash(git status),Bash(git diff),Bash(npm test),Bash(npm run build),Bash(npm exec --offline -- vitest run *)',
      '--append-system-prompt', [
        'Read AGENTS.md in this fixture for the project rules.',
        'This is a local evaluation. Use only the fixture and its installed tools. Leave changes in the worktree.',
        'Do not publish or contact other people, access another workspace, or use a running FRAMES instance.',
      ].join(' '),
    ];
    if (model) args.push('--model', model);
    const result = await run('claude', args, cwd, prompt, 600_000);
    if (result.code !== 0) {
      const message = result.stdout + result.stderr;
      if (/not logged in|log in|authentication|api key|unauthorized/i.test(message)) {
        throw new Error('Claude Code could not authenticate non-interactively.');
      }
      throw new Error(`Claude Code exited with code ${result.code}.`, { cause: message });
    }
    const answer = JSON.parse(result.stdout) as { is_error?: boolean; result?: unknown };
    if (answer.is_error || typeof answer.result !== 'string') throw new Error('Claude Code did not return a completed answer.');
    return answer.result;
  };
}

async function main(signal: AbortSignal) {
  const { git, run } = commands(signal);
  const { values } = parseArgs({ options: {
    case: { type: 'string', multiple: true },
    rules: { type: 'string' },
    'rules-ref': { type: 'string' },
    output: { type: 'string' },
    model: { type: 'string' },
    list: { type: 'boolean' },
    verbose: { type: 'boolean' },
  } });
  const cases = selectRuleCases(values.case ?? []);
  if (values.list) {
    console.log(cases.map(({ id, fixture }) => `${id}  ${fixture}`).join('\n'));
    return;
  }
  if (values.rules && values['rules-ref']) throw new Error('Choose either --rules or --rules-ref.');
  const repo = fileURLToPath(new URL('../', import.meta.url));
  const ref = values['rules-ref'];
  const rules = ref ? await git(repo, 'show', `${ref}:AGENTS.md`) : await readFile(values.rules ?? join(repo, 'AGENTS.md'), 'utf8');
  const version = await run('claude', ['--version'], repo);
  if (version.code !== 0) throw new Error('Could not read the Claude Code version.');
  const rulesBlob = (await run('git', ['hash-object', '--stdin'], repo, rules)).stdout.trim();
  const report = await runRulesEval({
    repo, rules, cases, agent: claudeAgent(run, values.model), signal,
    onCase: id => console.error(`Running ${id}`),
    ...(values.verbose ? { diagnostic: console.error } : {}),
  });
  console.log(formatReport(report));
  for (const { id, detail } of report.cases) {
    if (detail) console.error(`${id}  ${detail}`);
  }
  if (values.output) {
    await writeFile(values.output, JSON.stringify({ claude: version.stdout.trim(), model: values.model ?? 'default', rulesBlob, ...report }, null, 2) + '\n');
  }
  if (signal.aborted) process.exitCode = 130;
  else if (report.errors) process.exitCode = 1;
}

if (import.meta.main) {
  const interruption = new AbortController();
  const cancel = () => interruption.abort(new Error('Evaluation interrupted.'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    await main(interruption.signal);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = interruption.signal.aborted ? 130 : 1;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}
