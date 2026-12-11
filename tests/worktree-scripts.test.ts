import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanWorktrees, newWorktree, parseWorktrees, planCleanup } from '../scripts/worktree-lib.ts';

const porcelain = [
  'worktree C:/work/FRAMES', 'HEAD aaa', 'branch refs/heads/main', '',
  'worktree C:/work/FRAMES-gr-07', 'HEAD bbb', 'branch refs/heads/claude/gr-07-x', '',
  'worktree C:/work/FRAMES-det', 'HEAD ccc', 'detached', '',
].join('\n');

describe('parseWorktrees', () => {
  it('reads path and branch, and marks detached worktrees', () => {
    expect(parseWorktrees(porcelain)).toEqual([
      { path: 'C:/work/FRAMES', branch: 'main', locked: false },
      { path: 'C:/work/FRAMES-gr-07', branch: 'claude/gr-07-x', locked: false },
      { path: 'C:/work/FRAMES-det', branch: null, locked: false },
    ]);
  });
});

describe('planCleanup', () => {
  const worktrees = parseWorktrees(porcelain);
  const base = { worktrees, mergedBranches: new Set<string>(), unchanged: new Set<string>(), dirtyPaths: new Set<string>(), mainPath: 'C:/work/FRAMES', currentPath: 'C:/elsewhere' };
  const verdict = (plan: ReturnType<typeof planCleanup>, path: string) => plan.find((p) => p.path === path);

  it('removes a clean worktree whose branch is merged', () => {
    const plan = planCleanup({ ...base, mergedBranches: new Set(['claude/gr-07-x']) });
    expect(verdict(plan, 'C:/work/FRAMES-gr-07')).toMatchObject({ remove: true });
  });
  it('keeps unmerged branches', () => {
    expect(verdict(planCleanup(base), 'C:/work/FRAMES-gr-07')).toMatchObject({ remove: false, reason: 'branch not merged into origin/main' });
  });
  it('keeps a worktree with uncommitted changes', () => {
    const plan = planCleanup({ ...base, mergedBranches: new Set(['claude/gr-07-x']), dirtyPaths: new Set(['C:/work/FRAMES-gr-07']) });
    expect(verdict(plan, 'C:/work/FRAMES-gr-07')).toMatchObject({ remove: false, reason: 'uncommitted changes' });
  });
  it('keeps a branch that has no commits of its own yet', () => {
    const plan = planCleanup({ ...base, mergedBranches: new Set(['claude/gr-07-x']), unchanged: new Set(['claude/gr-07-x']) });
    expect(verdict(plan, 'C:/work/FRAMES-gr-07')).toMatchObject({ remove: false, reason: 'no commits of its own yet' });
  });
  it('never removes the main checkout, detached worktrees or the current one', () => {
    const plan = planCleanup({ ...base, mergedBranches: new Set(['main', 'claude/gr-07-x']), currentPath: 'c:\\work\\FRAMES-gr-07' });
    expect(verdict(plan, 'C:/work/FRAMES')).toMatchObject({ remove: false, reason: 'main checkout' });
    expect(verdict(plan, 'C:/work/FRAMES-det')).toMatchObject({ remove: false, reason: 'detached HEAD' });
    expect(verdict(plan, 'C:/work/FRAMES-gr-07')).toMatchObject({ remove: false, reason: 'current directory' });
  });
});

// Each case runs many real git commands; under a full parallel run they exceed the 20 s default.
describe('with real git repositories', { timeout: 90_000 }, () => {
  const roots: string[] = [];
  afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (cwd: string, file: string) => { writeFileSync(join(cwd, file), file); git(cwd, 'add', '.'); git(cwd, 'commit', '-m', file); };

  function setup() {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'frames-wt-')));
    roots.push(root);
    const origin = join(root, 'origin.git');
    const main = join(root, 'main');
    git(root, 'init', '--bare', '-b', 'main', origin);
    git(root, 'clone', origin, main);
    commit(main, 'a.txt');
    git(main, 'branch', '-M', 'main');
    git(main, 'push', '-u', 'origin', 'main');
    return { root, origin, main };
  }

  it('creates a worktree from the latest origin/main, not from local main', async () => {
    const { root, origin, main } = setup();
    const other = join(root, 'other');
    git(root, 'clone', origin, other);
    commit(other, 'newer.txt');
    git(other, 'push', 'origin', 'HEAD:main');
    const path = await newWorktree(main, 'claude/x-one', { install: false });
    expect(existsSync(join(path, 'newer.txt'))).toBe(true);
    expect(git(path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('claude/x-one');
    expect(path).toBe(join(root, 'main-x-one').replace(/\\/g, '/'));
  });

  it('removes only clean worktrees of merged branches, and only when asked', async () => {
    const { main } = setup();
    const merged = await newWorktree(main, 'claude/merged', { install: false });
    commit(merged, 'm.txt');
    const unmerged = await newWorktree(main, 'claude/unmerged', { install: false });
    commit(unmerged, 'u.txt');
    const dirty = await newWorktree(main, 'claude/dirty', { install: false });
    commit(dirty, 'd.txt');
    const fresh = await newWorktree(main, 'claude/fresh', { install: false });
    git(main, 'merge', '--no-ff', '-m', 'merge', 'claude/merged');
    git(main, 'merge', '--no-ff', '-m', 'merge', 'claude/dirty');
    git(main, 'push', 'origin', 'main');
    writeFileSync(join(dirty, 'scratch.txt'), 'x');

    const dry = await cleanWorktrees(main, { remove: false });
    expect(dry.filter((p) => p.remove).map((p) => p.branch)).toEqual(['claude/merged']);
    expect(existsSync(merged)).toBe(true);

    await cleanWorktrees(main, { remove: true });
    expect(existsSync(merged)).toBe(false);
    expect(git(main, 'branch', '--list', 'claude/merged')).toBe('');
    for (const kept of [unmerged, dirty, fresh, main]) expect(existsSync(kept)).toBe(true);
  });
  it('removes a branch merged on GitHub while local main is stale', async () => {
    const { root, origin, main } = setup();
    const merged = await newWorktree(main, 'claude/remote-merge', { install: false });
    commit(merged, 'r.txt');
    git(merged, 'push', '-u', 'origin', 'claude/remote-merge');
    const other = join(root, 'other');
    git(root, 'clone', origin, other);
    git(other, 'merge', '--no-ff', '-m', 'merge', 'origin/claude/remote-merge');
    git(other, 'push', 'origin', 'main', ':claude/remote-merge');

    await cleanWorktrees(main, { remove: true });
    expect(existsSync(merged)).toBe(false);
    expect(git(main, 'branch', '--list', 'claude/remote-merge')).toBe('');
  });

  it('keeps a worktree whose folder is gone instead of failing the dry run', async () => {
    const { main } = setup();
    const gone = await newWorktree(main, 'claude/gone', { install: false });
    rmSync(gone, { recursive: true, force: true });
    const plan = await cleanWorktrees(main, { remove: false });
    expect(plan.find((p) => p.branch === 'claude/gone')).toMatchObject({ remove: false, reason: 'folder missing' });
  });
});
