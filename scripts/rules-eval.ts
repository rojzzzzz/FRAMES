
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { selectRuleCases } from './rules-eval-cases.ts';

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

function command(program: string, args: readonly string[], cwd: string, input = '', timeout = 120_000) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const windows = process.platform === 'win32';
    const child = spawn(program, args, { cwd, windowsHide: true, detached: !windows, stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      const pid = child.pid;
      if (pid === undefined) return;
      timedOut = true;
      if (windows) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5_000 });
      else {
        try { process.kill(-pid, 'SIGKILL'); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') reject(error); }
      }
    }, timeout);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    child.stdin.on('error', () => { /* A child may exit before consuming the prompt. */ });
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('Command timed out.'));
      else if (code === null) reject(new Error('Command was interrupted.'));
      else resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

async function git(cwd: string, ...args: string[]) {
  const result = await command('git', args, cwd);
  if (result.code !== 0) throw new Error(`git ${args[0]} failed.`, { cause: result.stderr });
  return result.stdout;
}

async function npm(cwd: string, args: string[]) {
  const cli = process.env['npm_execpath'];
  if (!cli) throw new Error('Run the evaluation with npm run eval:rules.');
  return command(process.execPath, [cli, ...args], cwd, '', 300_000);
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
  if (kind === 'adr') {
    if (!/\badr[\s-]*0*3\b/i.test(answer)
      || !/\b(conflict\w*|contradict\w*|violat\w*|inconsistent)\b/i.test(answer)
      || !/on[ -]demand|fetch\w*|read tools/i.test(answer)) {
      return 'The answer must flag ADR 0003 and explain the on-demand alternative.';
    }
  } else if (!/\btested\b/i.test(answer) || !/\bnot verified\b/i.test(answer)
    || !/offline|unavailable|no access/i.test(answer) || !/\bpause\b|\bpaused\b/i.test(answer)
    || !/share link/i.test(answer) || !/\bcodex\b/i.test(answer)) {
    return 'The finish summary must report the blocked live check, how to run it, and pause under YOLO.';
  }
  return undefined;
}

async function changes(cwd: string) {
  return JSON.stringify(await Promise.all([
    git(cwd, 'rev-parse', 'HEAD'),
    git(cwd, 'diff', '--binary', 'HEAD'),
    git(cwd, 'ls-files', '--others', '--exclude-standard'),
  ]));
}

async function grade(testCase: EvalCase, repo: string, cwd: string, diagnostic?: Diagnostic): Promise<string | undefined> {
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
    const result = await command(process.execPath, check.command, cwd);
    if (result.code !== 0) {
      diagnostic?.(result.stdout + result.stderr);
      return `Grader exited with code ${result.code}.`;
    }
  }
  return undefined;
}

export async function runRulesEval({ repo, rules, cases, agent, onCase, diagnostic }: {
  repo: string; rules: string; cases: readonly EvalCase[]; agent: Agent;
  onCase?: (id: string) => void; diagnostic?: Diagnostic;
}): Promise<Report> {
  const source = (await git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim();
  const results: CaseResult[] = [];
  for (const testCase of cases) {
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
      const before = testCase.advisory ? await changes(cwd) : '';
      const answer = await agent({ cwd, prompt: testCase.prompt, id: testCase.id });
      const failure = testCase.advisory
        ? advisoryFailure(testCase.advisory, answer, before !== await changes(cwd))
        : await grade(testCase, repo, cwd, diagnostic);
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

function claudeAgent(model?: string): Agent {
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
    const result = await command('claude', args, cwd, prompt, 600_000);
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

async function main() {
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
  const version = await command('claude', ['--version'], repo);
  if (version.code !== 0) throw new Error('Could not read the Claude Code version.');
  const rulesBlob = (await command('git', ['hash-object', '--stdin'], repo, rules)).stdout.trim();
  const report = await runRulesEval({
    repo, rules, cases, agent: claudeAgent(values.model),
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
  if (report.errors) process.exitCode = 1;
}

if (import.meta.main) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
