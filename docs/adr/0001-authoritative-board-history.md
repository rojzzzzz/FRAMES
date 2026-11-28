# Authoritative board changes and selective task undo

Status: Accepted after FN-02 review. Demonstrated in the disposable FN-01/FN-02 proof and adopted for the initial production board in [ADR 0002](0002-production-board-and-startup.md).

## Context

FRAMES has an online Windows host that acts as the shared board authority. A delayed agent must preserve newer human work. Undo must target one agent task and retain subsequent work, including later changes to objects that task touched. A canvas snapshot and a global undo stack do not carry enough ownership information to meet these requirements.

The [two-browser proof and tests](../planning/frames-v1/F02-collaboration-proof.md) demonstrate a viable approach with the React Flow candidate from FN-01. [ADR 0003](0003-agent-context-selection.md) covers agent context selection (Q13).

## Decision

Use a single authoritative sequence of structured, attributed changes for this online-host workflow. Human and agent changes pass through the same validation and revision checks. Each mutable semantic field carries a revision token; object creation/deletion also carries an incarnation and whole-object revision. Geometry and content are separate fields, so a moved object does not automatically reject an independent text edit.

Prepare agent changes against explicit field revisions. Apply a proposed field only when its revision and object incarnation still match. Record rejected writes with their target, expected/current revisions, retained value, proposed value, actor and task. Do not silently rebase agent work over newer content. The proof permits safe fields of a batch to apply while exposing conflicts for the rest.

Journal accepted before/after values and originating task identities. Selective undo traverses that task's accepted changes in reverse order and applies compensating changes only while ownership remains safe. It preserves later writes, including equal-value/ABA edits. A task-created object survives if later work edits or references it. Record the inverse changes and unresolved reversals as a new attributed history entry; report partial undo explicitly. The proof can undo an older task while preserving a different task.

Preserve snapshots, original assets, task metadata and clocks together with the journal. Validate a reopened proof document by replaying its accepted changes and comparing the resulting board and revision clocks. Reset the transport generation on replacement so requests prepared for another loaded room cannot apply accidentally.

Use a separate canvas adapter over the semantic document boundary. React Flow provides rendering/interaction; it does not supply the authoritative document or task history. The proof transports commands over HTTP and committed snapshots over server-sent events. That transport is replaceable without changing these conflict/undo rules.

## Consequences

This provides deterministic, testable behavior compatible with a single online host. It needs no paid inference or synchronization service and does not require a CRDT for the demonstrated workflow. It deliberately rejects same-field stale edits instead of merging characters. Disconnected editing, automatic semantic merges and distributed multi-host authority are not demonstrated.

Production work still needs durable atomic commits/recovery, validated semantic operation schemas and dependency invariants, receipt retention, richer grouping/reference behavior, conflict resolution UX, bounded/compacted history, asset lifecycle, authenticated host/runtime boundaries where applicable, remote transport tests and capacity measurements. Accepting this approach does not mean those later slices are complete.

The proof keeps runtime objects directly in its semantic document for expedience. Production should put stable FRAMES operations and its own versioned schema in front of the canvas adapter, not expose native React Flow state as the public board contract.
