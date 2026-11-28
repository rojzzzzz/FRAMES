# F01 — Prove canvas rendering and document fidelity

Published: [#1](https://github.com/rojzzzzz/FRAMES/issues/1).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Build a small runnable proof that a genuinely open-source canvas foundation can display editable whiteboard objects and a readable Markdown document, save their structured state, and reopen it without losing information. Use this evidence to select a candidate foundation before committing production code to it.

## Acceptance criteria

- [ ] A runnable browser demo includes a note, shape, bound connector, image, group, and readable Markdown document; moving and resizing them remains usable.
- [ ] A save/reopen fixture preserves content, Markdown source, stable identities, position, size, style, ordering, grouping, connector bindings, original assets, and unfamiliar extension metadata.
- [ ] The proposed foundation can be redistributed in an MIT-licensed, self-hosted application without requiring downstream users to acquire production license keys.
- [ ] The demo uses normal files/assets and a versioned document boundary; it does not flatten the board into an image or discard semantic structure.
- [ ] Record the candidate, license evidence, extension limitations, and round-trip results so a fresh implementation session can use the findings. A viable candidate is demonstrated before this ticket is complete.

## Blocked by

None — no prerequisite tickets.

## Scope boundaries

This is a disposable technical proof, not the production application. Do not select an agent-context policy or assume a particular canvas engine is already approved.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 9, 13, 14, 40, 44, 48, 51, 52. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

