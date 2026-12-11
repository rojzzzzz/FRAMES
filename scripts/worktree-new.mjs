// `npm run worktree:new -- claude/gr-07-slug`: fetch, add a worktree from origin/main on a new branch, install dependencies.
import { newWorktree } from './worktree-lib.ts';

const [branch, flag] = process.argv.slice(2);
if (!branch || branch.startsWith('-')) { console.error('Usage: npm run worktree:new -- <branch> [--no-install]'); process.exit(1); }
try {
  console.log(await newWorktree(process.cwd(), branch, { install: flag !== '--no-install' }));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
