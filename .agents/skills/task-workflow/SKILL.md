---
name: task-workflow
description: Take a FRAMES change from worktree to merged pull request. Use before editing any file in this repository, and when committing, opening, reviewing or merging a pull request here.
---

# Task workflow

1. **Worktree.** `npm run worktree:new -- claude/<id>-<slug>` fetches, branches from `origin/main` (local `main` is often stale), puts the worktree beside the checkout and runs `npm ci`. Where the human wants worktrees elsewhere, run `git fetch origin`, `git worktree add -b <branch> <path> origin/main` and `npm ci` there.
2. **Build the change** there and commit it. `npm run test:unit` runs the domain tests in seconds; in a Claude Code session opened in the worktree, an edit hook typechecks and runs the related tests after each edit.
3. **Run `npm test`**, which also builds and typechecks `tests/`; `vitest` alone does neither. When the change affects what the app does or shows, follow `.agents/skills/verify/SKILL.md` too.
4. **Open the pull request.** Push the branch and run `gh pr create` into `main`. The body has the last lines of `npm test` and labels each claim as AGENTS.md describes.
5. **Get a review from someone other than the author.** In a fresh subagent, run `mattpocock-skills:code-review` against `origin/main` and give it `REVIEW.md` and the task's description; where that skill is not installed, give the subagent the diff with them. Fix what it finds, push, and rerun `npm test`. Done when every finding is fixed or listed in the body with the reason it stays.
6. **Merge** with `gh pr merge` once `npm test`, `Mutation tests`, `wording`, and `Browser tests` pass on the last commit.
7. **Clean up.** `npm run worktree:clean` lists worktrees whose branch is merged; `npm run worktree:clean -- --remove` removes them and keeps dirty, detached, unmerged and just-started ones.
