# F06 — Edit one board together with persistent participant attribution

Published: [#6](https://github.com/rojzzzzz/FRAMES/issues/6).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Allow multiple browser clients to join the same running board immediately, make live edits, and retain who created and changed the content without introducing accounts or a naming gate.

## Acceptance criteria

- [ ] A second browser can open the board URL and edit immediately without sign-in, approval, or completing a profile.
- [ ] Edits from both browsers converge through the authoritative document path rather than competing whole-file writes.
- [ ] Participants have durable local identities and display names sufficient for attribution without implying verified identity.
- [ ] Creators, editors, timestamps, and object identities survive save/reopen; a reconnect does not duplicate accepted edits.
- [ ] Connection loss is observable and recovery returns clients to consistent server state.
- [ ] Multi-browser behavioral tests cover simultaneous editing, participant attribution, reconnect, and continued editing while a synthetic remote operation is applied.

## Blocked by

- [F04 — Launch and reopen a project board with one Windows command](04-launch-persistent-windows-board.md)

## Scope boundaries

This establishes the shared editing path. Public internet exposure is delivered separately. Do not add guest roles or invitation approval.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 4, 5, 12, 13, 34, 45. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

