// Shared by `npm run worktree:new` and `npm run worktree:clean`. Plain TypeScript Node can run without a build.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

export type Worktree = { path: string; branch: string | null; locked: boolean };
export type Verdict = { path: string; branch: string | null; remove: boolean; reason: string };

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const same = (a: string, b: string) => {
  const key = (p: string) => resolve(p).replace(/\\/g, '/').replace(/\/$/, '');
  return process.platform === 'win32' ? key(a).toLowerCase() === key(b).toLowerCase() : key(a) === key(b);
};

export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain.split(/\r?\n\r?\n/).map((block) => block.trim()).filter(Boolean).map((block) => {
    const lines = block.split(/\r?\n/);
    const branch = lines.find((l) => l.startsWith('branch '));
    return {
      path: lines.find((l) => l.startsWith('worktree '))!.slice('worktree '.length),
      branch: branch ? branch.slice('branch refs/heads/'.length) : null,
      locked: lines.some((l) => l === 'locked' || l.startsWith('locked ')),
    };
  });
}

export type CleanupInput = {
  worktrees: Worktree[]; mergedBranches: Set<string>; unchanged: Set<string>; dirtyPaths: Set<string>;
  missingPaths?: Set<string>; mainPath: string; currentPath: string;
};

export function planCleanup(input: CleanupInput): Verdict[] {
  const { worktrees, mergedBranches, unchanged, dirtyPaths, missingPaths = new Set<string>(), mainPath, currentPath } = input;
  return worktrees.map(({ path, branch, locked }) => {
    const keep = (reason: string): Verdict => ({ path, branch, remove: false, reason });
    if (same(path, mainPath)) return keep('main checkout');
    if (same(path, currentPath)) return keep('current directory');
    if (branch === null) return keep('detached HEAD');
    if (locked) return keep('locked');
    if (missingPaths.has(path)) return keep('folder missing');
    if (!mergedBranches.has(branch)) return keep('branch not merged into origin/main');
    if (unchanged.has(branch)) return keep('no commits of its own yet');
    if ([...dirtyPaths].some((d) => same(d, path))) return keep('uncommitted changes');
    return { path, branch, remove: true, reason: 'merged into origin/main' };
  });
}

/** Worktree directory next to the main checkout: `<repo>-<last branch segment>`. */
export async function newWorktree(repo: string, branch: string, options: { install: boolean }): Promise<string> {
  const root = git(repo, 'rev-parse', '--show-toplevel');
  git(root, 'fetch', 'origin');
  const slug = branch.split('/').pop()!;
  const path = resolve(dirname(root), `${basename(root)}-${slug}`).replace(/\\/g, '/');
  git(root, 'worktree', 'add', '-b', branch, path, 'origin/main');
  if (options.install) execFileSync('npm', ['ci'], { cwd: path, stdio: 'inherit', shell: process.platform === 'win32' });
  return path;
}

export async function cleanWorktrees(repo: string, options: { remove: boolean }): Promise<Verdict[]> {
  const current = git(repo, 'rev-parse', '--show-toplevel');
  git(current, 'fetch', 'origin', '--prune');
  const worktrees = parseWorktrees(git(current, 'worktree', 'list', '--porcelain'));
  const mainPath = worktrees[0]!.path;
  const mergedBranches = new Set(git(current, 'for-each-ref', '--merged=origin/main', '--format=%(refname:short)', 'refs/heads').split(/\r?\n/).filter(Boolean));
  // A branch whose reflog holds only its creation has no commits of its own: it may be a task that just started.
  const unchanged = new Set(worktrees.flatMap((w) => (w.branch && Number(git(current, 'rev-list', '-g', '--count', `refs/heads/${w.branch}`)) === 1 ? [w.branch] : [])));
  const missingPaths = new Set(worktrees.filter((w) => !existsSync(w.path)).map((w) => w.path));
  const dirtyPaths = new Set(worktrees.filter((w) => !missingPaths.has(w.path) && git(w.path, 'status', '--porcelain').length > 0).map((w) => w.path));
  const plan = planCleanup({ worktrees, mergedBranches, unchanged, dirtyPaths, missingPaths, mainPath, currentPath: current });
  if (options.remove) {
    for (const v of plan.filter((p) => p.remove)) {
      git(current, 'worktree', 'remove', v.path); // no --force: git itself refuses if anything changed meanwhile
      // -D: merged into origin/main was checked above; -d would compare with a possibly stale local main.
      git(current, 'branch', '-D', v.branch!);
    }
  }
  return plan;
}
