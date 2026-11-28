# F05 — Draw connected diagrams and preserve image assets

Published: [#5](https://github.com/rojzzzzz/FRAMES/issues/5).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Let a person build a useful visual board with images, arrows, editable connectors, groups, and sections, then reopen it with the same structure and original assets.

## Acceptance criteria

- [ ] Users can add images, connect objects into diagrams, and create and manipulate groups and sections.
- [ ] Connectors retain their intended bindings as objects move; ordering, styling, grouping, position, size, and rotation survive reopening.
- [ ] Images keep original asset content with stable identities and portable references rather than host-specific absolute paths.
- [ ] The board retains creator/editor metadata and unfamiliar extension fields as rich objects are edited and saved.
- [ ] Browser-driven save/reopen tests cover an image, nested grouping, bound connectors, and representative geometry changes.

## Blocked by

- [F04 — Launch and reopen a project board with one Windows command](04-launch-persistent-windows-board.md)

## Scope boundaries

Images may be supplied by users or later by agents. Do not add an image-generation service or runnable embedded applications.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 9, 10, 11, 13, 44, 45, 48. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

