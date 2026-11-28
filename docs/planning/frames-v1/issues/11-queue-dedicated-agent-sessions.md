# F11 — Run queued tasks in dedicated board-and-agent sessions

Published: [#11](https://github.com/rojzzzzz/FRAMES/issues/11).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Using a deterministic adapter, make one dedicated session per board and agent, attach task progress and results to their request, queue work within a session, and run different sessions in parallel.

## Acceptance criteria

- [ ] Stable board/agent bindings route test requests into the correct dedicated session; another board does not reuse that session.
- [ ] Two requests for the same session run in order while requests for different agents can run concurrently.
- [ ] Browser-visible progress distinguishes queued, active, completed, interrupted, and failed work sufficiently for users to understand the result.
- [ ] Explanations remain attached to the origin and generated content refers back to the originating request and task.
- [ ] Humans can keep editing while tasks execute; repeated delivery or reconnect does not duplicate accepted task dispatch.
- [ ] Unavailable capabilities, permission denials, and runtime failures are reported without silently changing permissions or retrying external effects as though they were harmless.
- [ ] Native session identifiers and credentials remain host runtime state rather than portable board content.
- [ ] The adapter lifecycle contract is documented and demonstrated end to end with fixed test inputs.

## Blocked by

- [F08 — Discuss board objects and mention participants](08-converse-on-board-objects.md)
- [F10 — Let an independent agent client read and edit the board](10-publish-open-board-tool-contract.md)

## Scope boundaries

Test-supplied payloads are not a production context-selection default. Public contextual mention dispatch belongs to F16, which implements [ADR 0003](../../../adr/0003-agent-context-selection.md).

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 21, 22, 28, 32, 33, 34, 38, 50, 52. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

