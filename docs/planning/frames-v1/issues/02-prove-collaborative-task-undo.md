# F02 — Prove collaborative edits and selective task undo

Published: [#2](https://github.com/rojzzzzz/FRAMES/issues/2).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Extend the canvas proof with two browser participants and a deterministic agent task. Demonstrate that delayed agent changes and undo can preserve subsequent human work. Resolve the collaboration/history approach before building the production canvas.

## Acceptance criteria

- [ ] Two browser clients and a deterministic test agent can change a shared document and converge on the same visible result.
- [ ] An agent task creates or updates multiple objects, then a person edits an unrelated object and an object touched by that task.
- [ ] Undo reverses attributable task changes where safe, retains unrelated work, and preserves conflicting later human changes with an observable unresolved result.
- [ ] A delayed agent update cannot silently replace newer human content; the proof demonstrates the chosen conflict behavior.
- [ ] History remains structured and attributable after save/reopen. Record the viable approach, behavioral test cases, and limits for production implementation.

## Blocked by

- [F01 — Prove canvas rendering and document fidelity](01-prove-canvas-document-fidelity.md)

## Scope boundaries

Use fixed synthetic instructions and no paid inference. This proof must not decide Q13. If no viable approach is demonstrated, retain this as an open blocker rather than allowing production selection to proceed.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 12, 32, 34, 35, 36, 37. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

