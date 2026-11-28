# F14 — Preserve newer human work when agent results arrive late

Published: [#14](https://github.com/rojzzzzz/FRAMES/issues/14).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Apply the validated concurrency approach to production agent mutations so that a delayed agent result cannot silently overwrite human work performed after the agent read the board.

## Acceptance criteria

- [ ] A deterministic agent reads a revision, waits while a human edits the same object, and then submits its proposed change.
- [ ] Non-conflicting changes can be applied without overwriting newer fields; conflicting changes retain the newer human content and produce an observable unresolved outcome.
- [ ] Unrelated objects and tasks continue to be editable while a conflict is handled.
- [ ] Operation attribution and revision information explain which request attempted the change and survive save/reopen.
- [ ] Public-tool-to-multi-browser tests cover the same property, different properties, deleted objects, and retry/reconnect behavior.
- [ ] Behavior follows the F02 findings and remains independent of any particular model provider.

## Blocked by

- [F10 — Let an independent agent client read and edit the board](10-publish-open-board-tool-contract.md)

## Scope boundaries

This ticket handles production stale-edit semantics. It does not restore whole-board snapshots, decide Q13, or roll back external project-file effects.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 35, 38. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

