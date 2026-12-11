// `npm run worktree:clean` lists worktrees whose branch is merged into origin/main; add `-- --remove` to remove them.
import { cleanWorktrees } from './worktree-lib.ts';

const remove = process.argv.includes('--remove');
try {
  for (const v of await cleanWorktrees(process.cwd(), { remove })) {
    console.log(`${v.remove ? (remove ? 'removed' : 'would remove') : 'keep'}\t${v.branch ?? '(detached)'}\t${v.path}\t${v.reason}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
