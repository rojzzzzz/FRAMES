# F15 — Undo one agent task while preserving subsequent human work

Published: [#15](https://github.com/rojzzzzz/FRAMES/issues/15).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Give a collaborator one undo action for the board changes produced by an agent task, even when people and other agents have continued working.

## Acceptance criteria

- [ ] A single task that creates and changes several objects can be undone as one action.
- [ ] Unrelated later changes remain intact; later human changes to affected objects are preserved rather than erased.
- [ ] When later edits prevent a clean reversal, the UI identifies the unresolved result while retaining those edits.
- [ ] Coverage includes diagrams, groups/connectors, Markdown objects, and image references without deleting assets still used by other content.
- [ ] Task identities, attributed history, and undo behavior survive save/reopen for persisted board work.
- [ ] End-to-end tests exercise interleaved human/agent changes, overlapping tasks, and deletion/recreation cases.
- [ ] The control applies to board changes and does not imply reversal of arbitrary project-file changes or native tool side effects.

## Blocked by

- [F11 — Run queued tasks in dedicated board-and-agent sessions](11-queue-dedicated-agent-sessions.md)
- [F14 — Preserve newer human work when agent results arrive late](14-preserve-human-edits-from-stale-agents.md)

## Scope boundaries

Implement the semantics proven in F02 and the revision protection in F14; do not implement undo as replacing the shared board with an old snapshot.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 36, 37, 38. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

