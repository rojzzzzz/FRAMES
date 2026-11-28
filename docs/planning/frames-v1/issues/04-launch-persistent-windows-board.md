# F04 — Launch and reopen a project board with one Windows command

Published: [#4](https://github.com/rojzzzzz/FRAMES/issues/4).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Deliver the first production path: after prerequisites are installed, one command inside an existing project starts a local server, opens a browser board, and lets a solo user create notes, text, and shapes whose layout survives restart.

## Acceptance criteria

- [ ] From a chosen project folder on Windows, one command starts FRAMES and opens its board; starting again reopens the same saved work.
- [ ] The user can create, edit, move, resize, rotate, and layer the initial note/text/shape objects.
- [ ] Board data is stored in the project's .frames working folder using a documented versioned format with stable object identities, attribution, timestamps, and preserved extension metadata.
- [ ] Save/reopen tests through the running product preserve the initial content and geometry; confirmed save state is distinguishable from unsaved local state.
- [ ] The production choices follow the validated canvas/history findings and record relevant decisions. The application does not claim to isolate agents to the project folder.
- [ ] The initial source distribution carries the MIT license and required upstream notices; basic Windows prerequisites and startup are documented.
- [ ] Controls and layout make the workflow understandable without taglines, helper copy, or redundant secondary labels.

## Blocked by

- [F02 — Prove collaborative edits and selective task undo](02-prove-collaborative-task-undo.md)

## Scope boundaries

No agent integration, cloud hosting, or guest authentication is introduced. Later issues extend the same shared document model rather than replacing it with independent feature-specific state.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 1, 2, 6, 7, 9, 13, 43, 44, 48, 51, 52. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

