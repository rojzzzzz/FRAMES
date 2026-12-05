Cut taglines, helper text and secondary labels. If a screen needs them to make sense, fix the layout.

Make the best decision that will elevate all three: the user experience (UX), developer experience (DX), and agent experience (AX) always, without breaking anything.

## Git workflow

Never work on `main` directly. For every task:

1. Create a new git worktree on its own branch from the latest `main`.
2. Do the work there and commit it.
3. Push the branch and open a pull request into `main` with `gh pr create`.
4. Merge the pull request with `gh pr merge`, then remove the worktree.

## Agent skills

### Visual changes
Read [DESIGN.md](DESIGN.md) before changing the UI or brand assets.

### Implementing tasks
Every task that changes code goes through the `implement` skill, test-first with the `tdd` skill (Matt Pocock's skills). Do not skip them for small fixes.

### Kanvas
Plan and track work on the Kanvas board; follow `.agents/skills/kanvas/SKILL.md`.

When a task is done on the board, close the GitHub issue linked in its description (`gh issue close <number> --comment "..."`) and remove any `needs-info` label. At the start of a session, close the open issues of any tasks already marked done.

### Issue tracker
Before reading or publishing issues, read `docs/agents/issue-tracker.md`.

### Triage labels
Before triaging issues, read `docs/agents/triage-labels.md`.

### Domain docs
Single-context layout. Before exploring the codebase, read `docs/agents/domain.md`.
