Cut taglines, helper text and secondary labels. If a screen needs them to make sense, fix the layout.

Make the best decision that will elevate all three: the user experience (UX), developer experience (DX), and agent experience (AX) always, without breaking anything.

## Git workflow

Every change reaches `main` through a pull request from its own worktree, because several agents share this checkout and only what CI passed may land. Before editing any file, follow `.agents/skills/task-workflow/SKILL.md`. Merge only when `npm test`, `Mutation tests`, `wording`, and `Browser tests` pass on the final commit.

## Saying what was verified

In `finish` summaries on the board and in PR bodies, mark every claim as one of:

- **tested**: automated tests, with fake agents where an agent is involved;
- **live**: a real agent run or the running app, with the run record or log linked; `.agents/skills/verify/SKILL.md` runs the app;
- **not verified**: why not, and how to check it.

Never commit screenshots. Keep them in `%TEMP%` and describe in the pull request what they show. To show one on the board, run `kanvas.py attach` against the main checkout's board (`-b`), so removing the worktree does not lose it; `kanvas-files/` stays untracked.

When a task's done criterion needs a live agent and it has only been tested, say so in its summary and ask for it to stay in review until it has run live. Under YOLO, where `finish` would send such a task straight to done, `pause` it instead and ask the human.

`npm ci` installs commit hooks; hooks, CI and Kanvas enforce the [scriptable workflow checks](docs/agents/workflow-checks.md).

## Agent skills

### Visual changes
Read [DESIGN.md](DESIGN.md) before changing the UI or brand assets.

### Implementing tasks
Build every code change test-first with the `tdd` skill (Matt Pocock's skills), small fixes included. A test of text a person reads spells out the expected text itself; `npm test` only catches imported `*_MESSAGE` constants, not copied strings.

### Kanvas
Plan and track work on the Kanvas board; follow `.agents/skills/kanvas/SKILL.md`.

### Issue tracker
Before reading or publishing issues, read `docs/agents/issue-tracker.md`.

### Triage labels
Before triaging issues, read `docs/agents/triage-labels.md`.

### Domain docs
Single-context layout. Before exploring the codebase, read `docs/agents/domain.md`.
