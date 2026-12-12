import { afterEach, expect, test } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'frames-rules-')); roots.push(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Test'); git(root, 'config', 'user.email', 'test@example.com');
  return root;
}
function git(root: string, ...args: string[]) { return spawnSync('git', args, { cwd: root, encoding: 'utf8' }); }
const hook = resolve('scripts/pre-commit.mjs');
test('prepare installs a repository-local hooks path', () => {
  const root = repo();
  const result = spawnSync(process.execPath, [resolve('scripts/install-hooks.mjs')], { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(git(root, 'config', '--local', 'core.hooksPath').stdout.trim()).toBe('.githooks');
});
test('installed hook refuses main and allows task branches and linked worktrees', () => {
  const root = repo();
  git(root, 'config', 'core.hooksPath', resolve('.githooks'));
  const blocked = git(root, 'commit', '--allow-empty', '-m', 'blocked');
  expect(blocked.status).not.toBe(0);
  expect(blocked.stderr).toContain('Commits on main are blocked.');
  git(root, 'switch', '-c', 'task');
  expect(git(root, 'commit', '--allow-empty', '-m', 'allowed').status).toBe(0);
  const worktree = join(root, 'linked');
  expect(git(root, 'worktree', 'add', '-b', 'linked-task', worktree).status).toBe(0);
  expect(git(worktree, 'commit', '--allow-empty', '-m', 'linked').status).toBe(0);
});

test('pre-commit checks the staged board, blocking errors but allowing warnings', () => {
  const root = repo(); git(root, 'switch', '-c', 'task');
  const run = () => spawnSync(process.execPath, [hook], { cwd: root, encoding: 'utf8' });
  writeFileSync(join(root, 'kanvas.json'), 'invalid');
  expect(run().status).toBe(0); // Unstaged boards do not invoke Python.
  git(root, 'add', 'kanvas.json');
  writeFileSync(join(root, 'kanvas.json'), JSON.stringify({ kanvas: 1, groups: [], tasks: [] }));
  expect(run().status).not.toBe(0); // Validate index, not the repaired working copy.
  git(root, 'add', 'kanvas.json');
  expect(run().status).toBe(0);
  writeFileSync(join(root, 'kanvas.json'), JSON.stringify({ kanvas: 1, groups: [], tasks: [
    { id: 'G-01', title: 'A', state: 'done', deps: ['G-02'] }, { id: 'G-02', title: 'B', state: 'todo' },
  ] }));
  git(root, 'add', 'kanvas.json');
  const warning = run();
  expect(warning.stdout).toContain('warning:'); expect(warning.status).toBe(0);
});

const kanvas = resolve('.agents/skills/kanvas/kanvas.py');
test.each([
  ['Verified the hook.', false], ['unverified behavior', true], ['not verified: run it live.', true],
  ['**NOT VERIFIED**: awaiting CI.', true], ['tested: verified using fake agents.', true],
  ['- **live**: verified in the app.', true], ['tested: passes. Verified the UI.', false],
  ['tested: passes\nverified the UI', false], ['not verified, but verified the hook.', false],
  ['tested: not verified live; verified with fakes.', true], ['The live UI was verified.', false],
  ['not yet verified', false], ['verification completed', true],
])('finish and PR wording agree for %s', (summary, allowed) => {
  const root = repo(), board = join(root, 'kanvas.json');
  writeFileSync(board, JSON.stringify({ kanvas: 1, groups: [], tasks: [{ id: 'G-01', title: 'Task', state: 'doing' }] }));
  const finished = spawnSync('python', [kanvas, '-b', board, 'finish', 'G-01', '-m', summary], { encoding: 'utf8' });
  expect(finished.status, finished.stdout + finished.stderr).toBe(allowed ? 0 : 1);
  expect(JSON.parse(readFileSync(board, 'utf8')).tasks[0].state).toBe(allowed ? 'review' : 'doing');
  const event = join(root, 'event.json');
  writeFileSync(event, JSON.stringify({ pull_request: { body: summary } }));
  const pr = spawnSync(process.execPath, [resolve('scripts/check-pr-body.mjs')], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_EVENT_PATH: event }, timeout: 10000,
  });
  expect(pr.status, pr.stderr).toBe(allowed ? 0 : 1);
});
test('Kanvas CLI copies stay identical', () => {
  expect(readFileSync('.agents/skills/kanvas/kanvas.py')).toEqual(readFileSync('.claude/skills/kanvas/kanvas.py'));
});
