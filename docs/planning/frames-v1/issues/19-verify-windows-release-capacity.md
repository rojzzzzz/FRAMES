# F19 — Verify the Windows release with 10 people and 2–3 agents

Published: [#19](https://github.com/rojzzzzz/FRAMES/issues/19).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Demonstrate that a new Windows host can install and operate the complete v1 workflow and that the stated collaboration target works through Funnel. Publish reproducible setup, integration, format, and capacity documentation with the MIT distribution.

## Acceptance criteria

- [ ] From a clean supported Windows environment, documented initial prerequisites lead to one-command project startup and a usable sharing link.
- [ ] Establish and record host hardware, supported browser versions, a representative board fixture, workload, and numeric responsiveness thresholds before assessing the capacity run.
- [ ] Validate 10 connected collaborators and 2–3 active agents through Funnel while people edit and read generated documents; record latency and failures against the agreed thresholds.
- [ ] Exercise the complete workflow with live Claude Code and Codex adapters plus an independent deterministic adapter for the third-agent/conformance scenario.
- [ ] Verify remote artifact delivery, rich export/import, reconnect, recovery, stale-edit protection, and task undo under the representative workload.
- [ ] Document supported agent setup and extension contracts, storage/format compatibility, MIT licensing and upstream notices, and host-online availability.
- [ ] Resolve failures against the existing acceptance criteria; propose separate scope changes rather than silently relaxing the product requirements.

## Blocked by

- [F16 — Turn shared-board agent mentions into visible work](16-mention-agents-from-shared-board.md)
- [F17 — Move a complete board using a portable .frames archive](17-export-import-lossless-board.md)
- [F18 — Recover saved boards and interrupted agent work after restart](18-recover-board-and-agent-tasks.md)

## Scope boundaries

This is the integrated release/capacity proof after the individual slices pass their own tests, not a substitute for testing each slice. No Linux/macOS host release or hosted cloud service is included.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 1, 2, 3, 4, 5, 7, 8, 12, 18, 19, 32, 34, 39, 44, 46, 47, 49, 51, 52, 53. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

