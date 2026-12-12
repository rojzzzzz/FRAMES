import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || 'Git failed.');
  return result.stdout;
}
try {
  if (git('symbolic-ref', '--short', 'HEAD').trim() === 'main') throw new Error('Commits on main are blocked. Create a task worktree.');
  const staged = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0');
  if (staged.includes('kanvas.json')) {
    const temp = mkdtempSync(join(tmpdir(), 'frames-staged-board-'));
    try {
      const board = join(temp, 'kanvas.json');
      writeFileSync(board, git('show', ':kanvas.json'));
      const result = spawnSync('python', [fileURLToPath(new URL('../.agents/skills/kanvas/kanvas.py', import.meta.url)), '-b', board, 'check'], { stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('Staged kanvas.json failed kanvas check.');
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
