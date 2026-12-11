Cut taglines, helper text and secondary labels. If a screen needs them to make sense, fix the layout.

Make the best decision that will elevate all three: the user experience (UX), developer experience (DX), and agent experience (AX) always, without breaking anything.

## Git workflow

Never work on `main` directly. For every task:

1. Create the worktree with `npm run worktree:new -- claude/<id>-<slug>`: it fetches, branches from `origin/main` (never local `main`), puts the worktree beside the checkout and runs `npm ci`.
2. Do the work there and commit it.
3. Run `npm test`, not `vitest` alone: it also builds and typechecks `tests/`. Paste its last lines in the PR body.
4. Push the branch and open a pull request into `main` with `gh pr create`.
5. Have the diff reviewed by someone other than its author: in a fresh subagent, run `mattpocock-skills:code-review` against `origin/main`, or, where that skill is not installed, give the subagent the diff and the task's description to review. Fix what it finds, push, and rerun `npm test`.
6. Merge with `gh pr merge` once the required `npm test` check passes, then run `npm run worktree:clean` to list worktrees whose branch is merged, and `npm run worktree:clean -- --remove` to remove them (it keeps dirty, detached, unmerged and just-started ones).

## Saying what was verified

In `finish` summaries on the board and in PR bodies, mark every claim as one of:

- **tested**: automated tests, with fake agents where an agent is involved;
- **live**: a real agent run or the running app, with the run record or log linked;
- **not verified**: why not, and how to check it.

Never write "verified" on its own. When a task's done criterion needs a live agent and it has only been tested, say so in its summary and ask for it to stay in review until it has run live. Under YOLO, where `finish` would send such a task straight to done, `pause` it instead and ask the human.

## Agent skills

### Visual changes
Read [DESIGN.md](DESIGN.md) before changing the UI or brand assets.

### Implementing tasks
Build every code change test-first with the `tdd` skill (Matt Pocock's skills), small fixes included. A test of text a person reads spells out the expected text itself; it never copies the string from the code, or it passes with the bug.

### Kanvas
Plan and track work on the Kanvas board; follow `.agents/skills/kanvas/SKILL.md`.

When a task is done on the board, close the GitHub issue linked in its description (`gh issue close <number> --comment "..."`) and remove any `needs-info` label. At the start of a session, close the open issues of any tasks already marked done.

### Issue tracker
Before reading or publishing issues, read `docs/agents/issue-tracker.md`.

### Triage labels
Before triaging issues, read `docs/agents/triage-labels.md`.

### Domain docs
Single-context layout. Before exploring the codebase, read `docs/agents/domain.md`.
