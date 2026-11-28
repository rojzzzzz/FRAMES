# F08 — Discuss board objects and mention participants

Published: [#8](https://github.com/rojzzzzz/FRAMES/issues/8).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Let collaborators have persistent conversations attached to board objects and address other participants. Keep the origin, replies, and references readable in the shared board.

## Acceptance criteria

- [ ] A collaborator starts a conversation from a board object; another participant sees and replies to it live.
- [ ] People can address another participant in the conversation without creating accounts or blocking editing on a profile step.
- [ ] Conversation messages retain participant identity, timestamps, and a stable association with their origin across save/reopen.
- [ ] Moving or deleting the origin does not silently erase the conversation or make its provenance untraceable.
- [ ] Browser tests verify attached replies and references without requiring a global chat as the only way to find the discussion.

## Blocked by

- [F06 — Edit one board together with persistent participant attribution](06-collaborate-with-attribution.md)

## Scope boundaries

This provides origins for later agent tasks. It does not automatically dispatch agent mentions or decide which contextual content an agent receives.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 14, 15, 16, 41, 45. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

