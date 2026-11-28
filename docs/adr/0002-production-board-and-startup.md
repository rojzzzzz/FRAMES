# Production semantic board and project-local startup

Status: Implemented for F04 and accepted after FN-03 review.

## Context

Accepted FN-01 proved editable objects, Markdown extensibility and lossless document/asset round trips with React Flow 13.0.3. Accepted FN-02 proved online-host sequencing, field revisions and compensating task undo across two browser participants. [ADR: authoritative history](0001-authoritative-board-history.md) describes that validated approach. [ADR: agent context selection](0003-agent-context-selection.md) separately resolves Q13; this initial production slice introduces no agent integration.

F04 needs a Windows command that opens a project-local board and restores its content/layout on restart. Production must not use native canvas-library state as its document contract or create independent models for later features.

## Decision

Use React Flow's public MIT core for viewport interaction, selection, dragging and accessible graph wrappers. Application-owned semantic objects map into that renderer. The board owns its content, geometry (including rotation), styles, order, provenance, actor identities and structured history. Custom rotation-aware resize controls keep the opposite corner fixed; the adapter maps semantic order to manual stacking and keeps selection local.

Persist a documented `frames-board` version 1 working document under the selected project's `.frames` folder. Preserve unfamiliar extension fields through known-field edits. The initial object types are notes, text and shapes; connections/assets remain reserved collections. Subsequent feature slices extend this model and the same authority.

Use a Node.js 24 local HTTP host with a serialized command queue. Commands carry object incarnation and semantic field/order preconditions. The initial human save batch is atomic: reject it if any precondition fails. Record canonical before/after effects and attribution for every accepted request. Request identity is retained in history so an acknowledgement lost after disk commit can be retried without repeating the change. This adopts the validated revision/history mechanism; later agent slices implement the proof's explicit partial-conflict and task-undo workflows over the production semantics.

Write, flush and replace the board file before confirming Saved to the browser. Distinguish unsaved local edits, writes in progress, confirmed state and failures. Preserve edits made during a save by rebasing only those later local semantic intents onto its acknowledged result. A failed save keeps local work and the retry receipt; a stale-field rejection never becomes a blind overwrite.

Distribute a `frames` CLI with a Windows source-checkout wrapper. Default to the current project folder, choose an available localhost port, and open the default browser only after the host is ready. A project lock identifies a running host; another invocation reopens it. Reclaim a terminated host's lock, and keep separate projects independent. A browser-open failure leaves a reachable printed URL.

Ship the MIT license and original dependency notices with source packages and static client output. Pin versions that were proven. Compile server/domain TypeScript to JavaScript for distribution: Node's native type stripping refuses TypeScript inside `node_modules`, which the isolated package installation test caught. Keep the full TypeScript source and source maps in the package for development.

## Consequences

This delivers the first persistent solo path without exposing native React Flow objects as board storage. It provides the durable authority and journal that later collaboration and agent tools can share. Startup does not require a database service, cloud account or canvas license key.

Normal restart, stale-host restart, failed disk write, lost acknowledgement, concurrent saves, Unicode project paths, metadata round trips and actual browser geometry workflows are covered by tests. Shutdown after confirmed saves retains the board. Full power-loss recovery, retention/compaction, collaboration through Funnel, runtime adapters, public tool contract, agent conflicts/undo, and release-capacity validation remain their assigned later slices.

The selected project is a storage location and eventual agent working context, not an isolation boundary. No agent permissions, accounts, runtime configuration or filesystem sandbox are changed.
