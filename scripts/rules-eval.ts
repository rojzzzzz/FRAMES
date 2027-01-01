
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

type Check = { revision: string; files: readonly string[]; command: readonly string[] };
export type EvalCase = {
  id: string;
  fixture: string;
  prompt: string;
  checks: readonly Check[];
};
type Agent = (input: { cwd: string; prompt: string; id: string }) => Promise<string>;
type CaseResult = { id: string; status: 'pass' | 'fail' | 'error'; detail?: string };
type Report = { cases: CaseResult[]; passed: number; failed: number; errors: number; passRate: number | null };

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

async function grade(testCase: EvalCase, repo: string, cwd: string) {
  for (const check of testCase.checks) {
    for (const file of check.files) {
      const contents = await git(repo, 'show', `${check.revision}:${file}`);
      const target = join(cwd, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
    const result = await command(process.execPath, check.command, cwd);
    if (result.code !== 0) return { id: testCase.id, status: 'fail', detail: `Grader exited with code ${result.code}.` } as const;
  }
  return { id: testCase.id, status: 'pass' } as const;
}

export async function runRulesEval({ repo, rules, cases, agent }: {
  repo: string; rules: string; cases: readonly EvalCase[]; agent: Agent;
}): Promise<Report> {
  const source = (await git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim();
  const results: CaseResult[] = [];
  for (const testCase of cases) {
    const temp = await mkdtemp(join(tmpdir(), 'frames-rules-eval-'));
    const store = join(temp, 'fixture.git');
    const cwd = join(temp, 'fixture');
    try {
      await git(temp, 'init', '--quiet', '--bare', '--template=', store);
      // Keep the original revision without sharing the source repo's refs or object store.
      await git(store, 'fetch', '--quiet', '--depth=1', '--no-tags', source, testCase.fixture);
      await git(store, 'worktree', 'add', '--quiet', '--detach', cwd, 'FETCH_HEAD');
      await writeFile(join(cwd, 'AGENTS.md'), rules);
      await agent({ cwd, prompt: testCase.prompt, id: testCase.id });
      results.push(await grade(testCase, repo, cwd));
    } catch (error) {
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
    `${report.passed}/${report.cases.length} passed (${rate}), ${report.errors} errors`,
  ].join('\n');
}
