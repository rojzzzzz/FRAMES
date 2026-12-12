import { spawnSync } from 'node:child_process';

// A relative hooksPath resolves inside each linked worktree, using that branch's hooks.
const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
