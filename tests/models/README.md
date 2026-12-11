# History reference model (GR-20)

`history-model.ts` specifies the scalar history rules from
[ADR 0001](../../docs/adr/0001-authoritative-board-history.md), independently of
product types, effect records, and helpers. `text` represents content; `x`
represents the separate geometry field. Each accepted write advances the board
revision and only its field clock. Deletion reserves the identity with a
tombstone. Restoring a deletion retains incarnation and advances field clocks.

There are two explicit operations:

- `revert` describes today's revision undo: only the author can undo, and later
  effective edits must first be undone by that same author. Conflict-only events
  do not block undo. A reversal is itself a new revision with inverse edits.
- `undoTask` specifies the proposed task compensation: visit accepted task writes
  backwards, restoring only values whose revision ownership is still safe.
  Later writes by humans or other tasks survive, including equal-value writes.
  Conflicted targets are returned. Task-created objects edited later survive;
  removed objects are not resurrected by compensating a field. A task deletion
  can be restored only while its tombstone is still owned by the task. Logical
  ownership walks through the task's repeated writes while physical clocks
  advance to the compensation revision. Conflict proposals are not writes.

`history-model.test.ts` checks worked examples of the proposed contract.
`history-product.test.ts` compares the existing product API against the revision
model after every step of 300 generated sequences (up to 60 commands, seed
20261211). It also compares single-write task compensation against product undo
for 100 generated text/geometry examples (seed 20). Fast-check reports and shrinks
a failing sequence. Requests use model clocks, rather than reading the product's
clocks to construct an expectation. Reopening passes through the product's saved
document parser.

## Tested gaps to carry into AG-06

These are missing task-undo capabilities, not new product regressions. The product
has no task-undo request. The gap tests explicitly assert both outcomes and do
not weaken the generated revision-undo property with exclusions.

1. Create a note (r1); agent task moves it (r2); human changes its text (r3).
   `undoTask` restores the geometry and retains human text and its r3 clock.
   Product `revert: 2, expectedRevision: 3` as the agent rejects the entire undo
   with "The board changed since this action. Undo is unavailable."
2. Create a note (r1); one agent task writes text `First` (r2), then `Second`
   (r3). Model task compensation restores the original text in r4. Product
   `revert: 3` restores `First`; the earlier task write remains. Undoing r2 is
   a separate revision request, not a single task operation.

AG-06's implementation was reverted by commit `58a274a` (PR #77) after the board
feedback "Makes it worse". The history supplies no more specific cause; these
tests do not claim to diagnose that feedback.

## Limits

**tested:** these are in-memory domain tests with synthetic human/agent actors
and recorded conflict metadata, without inference or runtime adapters.

**not verified:** this scalar model does not specify connector/group reference
dependencies, asset retention, review-resolution commands, atomic multi-command
task compensation, repeated task-undo receipts, or the UI. In particular, AG-06
must extend the model to protect later references before deleting task-created
objects; editing the object is only one way later work can depend on it. Add
model transitions and product comparison cases for those contracts before
implementing them. No real agent or browser was run for this task.

Run the focused specification with
`npx vitest run tests/history-model.test.ts tests/history-product.test.ts`;
the required full check remains `npm test` (also builds and typechecks tests).
