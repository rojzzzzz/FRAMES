import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, project, repository } from './helpers';

const hook = join(repository, '.claude', 'hooks', 'on-stop.mjs');
const folders: string[] = [];

async function repoWithCheck(script: string) {
  const folder = await project('stop-hook ');
  folders.push(folder);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  await mkdir(join(folder, 'scripts'));
  await writeFile(join(folder, 'scripts', 'check.sh'), script);
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  git('checkout', '-q', '-b', 'feature');
  return folder;
}

function stop(folder: string, session = 'session-1', cwd = folder) {
  const run = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: session, hook_event_name: 'Stop', cwd }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: folder },
    encoding: 'utf8',
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

afterEach(async () => { await Promise.all(folders.splice(0).map(cleanup)); });

// Each test starts the hook several times, and each run spawns git and bash: slow on a busy Windows machine.
describe('Stop hook', { timeout: 60000 }, () => {
  it('lets Claude stop when the checks pass', async () => {
    const folder = await repoWithCheck('echo all good\nexit 0\n');
    expect(stop(folder).code).toBe(0);
  });

  it('keeps Claude working, with the failure on stderr, when a check fails', async () => {
    const folder = await repoWithCheck('echo "lint: 3 problems"\nexit 1\n');
    const result = stop(folder);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('lint: 3 problems');
  });

  it('gives up after three failures in a row, so a check Claude cannot fix does not loop forever', async () => {
    const folder = await repoWithCheck('echo "flaky"\nexit 1\n');
    expect(stop(folder).code).toBe(2);
    expect(stop(folder).code).toBe(2);
    const third = stop(folder);
    expect(third.code).toBe(0);
    expect(JSON.parse(third.stdout)).toEqual({ systemMessage: 'scripts/check.sh still fails after 3 tries. Run it yourself before merging.' });
    expect(stop(folder, 'session-2').code).toBe(2);
  });

  it('skips the checks when nothing changed since they last passed, and runs them again after a change', async () => {
    const folder = await repoWithCheck('echo run >> runs.log\nexit 0\n');
    const runs = () => readFileSync(join(folder, 'runs.log'), 'utf8').split('\n').filter(Boolean).length;
    await writeFile(join(folder, '.gitignore'), 'runs.log\n');
    expect(stop(folder).code).toBe(0);
    expect(stop(folder).code).toBe(0);
    expect(runs()).toBe(1);
    await writeFile(join(folder, 'feature.ts'), 'export const x = 1;\n');
    expect(stop(folder).code).toBe(0);
    expect(runs()).toBe(2);
  });

  it('skips the checks when only the Kanvas board changed', async () => {
    const folder = await repoWithCheck('echo run >> runs.log\nexit 0\n');
    await writeFile(join(folder, '.gitignore'), 'runs.log\n');
    const runs = () => readFileSync(join(folder, 'runs.log'), 'utf8').split('\n').filter(Boolean).length;
    expect(stop(folder).code).toBe(0);
    await writeFile(join(folder, 'kanvas.json'), '{"tasks":[]}\n');
    await mkdir(join(folder, 'kanvas-files'));
    await writeFile(join(folder, 'kanvas-files', 'shot.png'), 'png');
    expect(stop(folder).code).toBe(0);
    expect(runs()).toBe(1);
  });

  it('checks the worktree the session works in, not the folder Claude started in', async () => {
    const started = await repoWithCheck('echo "root checkout"\nexit 1\n');
    const worktree = await repoWithCheck('echo "worktree broke"\nexit 1\n');
    const result = stop(started, 'session-1', join(worktree, 'scripts'));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('worktree broke');
  });

  it('leaves main alone, since work happens on branches', async () => {
    const folder = await repoWithCheck('echo "main broke"\nexit 1\n');
    execFileSync('git', ['-C', folder, 'checkout', '-q', '-B', 'main']);
    expect(stop(folder).code).toBe(0);
  });

  it('lets Claude stop in a branch that has no scripts/check.sh yet', async () => {
    const folder = await repoWithCheck('exit 1\n');
    execFileSync('git', ['-C', folder, 'rm', '-q', 'scripts/check.sh']);
    expect(stop(folder).code).toBe(0);
  });
});
