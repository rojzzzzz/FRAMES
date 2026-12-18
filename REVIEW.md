# Reviewing FRAMES

Report a finding as **Important** or **Nit**, with the file and line that show it and the input or state that makes it fail.

## Important

- A board change is lost, overwritten or silently altered: in `.frames/`, in an unsaved draft, through undo, or when two people or agents edit at once.
- A guest on the Share link can do what only the Host may, reach a file outside the board, or see a secret or a local path.
- An agent runs, writes or uses a connector without the Host having allowed it.
- FRAMES stops starting, saving, stopping or reconnecting on Windows.
- A test passes with the bug in place, or copies the text it checks from the code.
- A pull request claims more than its evidence shows.

When a bug is one case of a pattern, name the other places that have it.

## Broke before

Give a change here a second look:

- **Who is asking** (`src/server/access.ts`, `http.ts`): forwarded requests, missing cookies, guests who have not joined.
- **Host lock and shutdown** (`host-lock.ts`, `host.ts`): stale locks, process start times, children left running.
- **Agent adapters and sessions** (`claude-code.ts`, `codex*.ts`, `agent-sessions.ts`): denied tools, resumed sessions, failures reported as success.
- **Undo and concurrent edits** (`src/domain/board-changes.ts`, `board-revert.ts`, `src/client/editor.ts`, `editor-sync.ts`).
- **Canvas shortcuts, paste and focus** while a menu, dialog or text box is open.
- **Contrast** in both themes, and layout in narrow windows.

## Nits

Report five at most, worst first. Style counts as a nit.

## Skip

`package-lock.json`, `THIRD_PARTY_NOTICES.txt`, `kanvas.json`, `proofs/`, `docs/evidence/`, and what `scripts/check.sh` already fails on: types, lint, layer rules, dead code.
