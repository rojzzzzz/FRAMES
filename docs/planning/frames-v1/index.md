# FRAMES v1 — Ticket breakdown

Source: [approved PRD](../../PRD.md). Tracker: GitHub Issues in rojzzzzz/FRAMES.

Status: Published and verified in GitHub: 19 issues with 28 native blocker relationships. Eighteen issues carry ready-for-agent; F03 carries needs-info and remains deferred. Ticket creation did not start implementation or reopen Q13.

## Breakdown

19 tickets: two technical proofs, one explicitly deferred decision gate, and 16 production workflow slices. Every production slice includes externally observable acceptance tests. The proofs address known feasibility risks rather than introducing a separate horizontal infrastructure phase.

| Ticket ID | Issue | Blocked by |
| --- | --- | --- |
| [F01](issues/01-prove-canvas-document-fidelity.md) / [#1](https://github.com/rojzzzzz/FRAMES/issues/1) | Prove canvas rendering and document fidelity | None |
| [F02](issues/02-prove-collaborative-task-undo.md) / [#2](https://github.com/rojzzzzz/FRAMES/issues/2) | Prove collaborative edits and selective task undo | F01 |
| [F03](issues/03-deferred-agent-context-decision.md) / [#3](https://github.com/rojzzzzz/FRAMES/issues/3) | Resolve agent context selection when the user reopens Q13 **(deferred)** | None |
| [F04](issues/04-launch-persistent-windows-board.md) / [#4](https://github.com/rojzzzzz/FRAMES/issues/4) | Launch and reopen a project board with one Windows command | F02 |
| [F05](issues/05-draw-rich-diagrams-and-images.md) / [#5](https://github.com/rojzzzzz/FRAMES/issues/5) | Draw connected diagrams and preserve image assets | F04 |
| [F06](issues/06-collaborate-with-attribution.md) / [#6](https://github.com/rojzzzzz/FRAMES/issues/6) | Edit one board together with persistent participant attribution | F04 |
| [F07](issues/07-share-through-tailscale-funnel.md) / [#7](https://github.com/rojzzzzz/FRAMES/issues/7) | Join and edit through a Tailscale Funnel link | F06 |
| [F08](issues/08-converse-on-board-objects.md) / [#8](https://github.com/rojzzzzz/FRAMES/issues/8) | Discuss board objects and mention participants | F06 |
| [F09](issues/09-read-and-download-canvas-documents.md) / [#9](https://github.com/rojzzzzz/FRAMES/issues/9) | Read and download Markdown documents on the shared canvas | F05, F06 |
| [F10](issues/10-publish-open-board-tool-contract.md) / [#10](https://github.com/rojzzzzz/FRAMES/issues/10) | Let an independent agent client read and edit the board | F09 |
| [F11](issues/11-queue-dedicated-agent-sessions.md) / [#11](https://github.com/rojzzzzz/FRAMES/issues/11) | Run queued tasks in dedicated board-and-agent sessions | F08, F10 |
| [F12](issues/12-connect-claude-code.md) / [#12](https://github.com/rojzzzzz/FRAMES/issues/12) | Connect Claude Code without changing its tools or permissions | F11 |
| [F13](issues/13-connect-codex.md) / [#13](https://github.com/rojzzzzz/FRAMES/issues/13) | Connect Codex without changing its tools or permissions | F11 |
| [F14](issues/14-preserve-human-edits-from-stale-agents.md) / [#14](https://github.com/rojzzzzz/FRAMES/issues/14) | Preserve newer human work when agent results arrive late | F10 |
| [F15](issues/15-undo-agent-task-selectively.md) / [#15](https://github.com/rojzzzzz/FRAMES/issues/15) | Undo one agent task while preserving subsequent human work | F11, F14 |
| [F16](issues/16-mention-agents-from-shared-board.md) / [#16](https://github.com/rojzzzzz/FRAMES/issues/16) | Turn shared-board agent mentions into visible work | F03, F07, F12, F13, F15 |
| [F17](issues/17-export-import-lossless-board.md) / [#17](https://github.com/rojzzzzz/FRAMES/issues/17) | Move a complete board using a portable .frames archive | F15 |
| [F18](issues/18-recover-board-and-agent-tasks.md) / [#18](https://github.com/rojzzzzz/FRAMES/issues/18) | Recover saved boards and interrupted agent work after restart | F12, F13, F14 |
| [F19](issues/19-verify-windows-release-capacity.md) / [#19](https://github.com/rojzzzzz/FRAMES/issues/19) | Verify the Windows release with 10 people and 2–3 agents | F16, F17, F18 |

## Dependency and scheduling rules

- The first implementation frontier is F01. F03 has no technical prerequisites but remains explicitly held at the user's request. No implementation has been started by the ticket-creation instruction.
- F03 is Q13. The user reopened and decided it on 2026-11-28 ([ADR 0003](../../adr/0003-agent-context-selection.md)). F16 implements that contract.
- Public board tools, session scheduling, and adapter proofs can be developed with fixed synthetic instructions without selecting a production context policy.
- F01/F02 prove the canvas and history approach. Production behavior is delivered and tested by later slices; a failed proof remains an unresolved blocker.
- F05/F06, F07/F08, the Claude Code/Codex adapters, and parts of conflict handling can proceed independently once their actual prerequisites complete. Numeric order is not a requirement to serialize unrelated issues.
- Blocker lists contain direct prerequisite edges, not every transitive ancestor. Implement from the frontier: all blockers resolved, and no explicit user hold.
- Export/import follows the complete attributed task-history model so it can preserve the full agreed document rather than a prematurely reduced format.
- Every issue is sized for one fresh implementation context and includes its own behavioral acceptance criteria. If a proof shows a slice cannot fit, revise the proposal before beginning it.

## Publication

All tickets were published in dependency order. Each GitHub issue has real issue references in its Blocked by section, and all 28 corresponding native blocking relationships were created and verified. Issue bodies, labels, and dependency links were read back after publication. Stable ticket markers allow publication retries to reconcile existing issues.

The implementation/proof issues are labelled ready-for-agent and remain subject to their blockers. The Q13 gate is held under needs-info without that readiness label. The source is a local PRD; no existing parent issue was assumed, modified, or closed.

## Shared requirements carried into implementation

- Windows host, one-command project startup after setup, Tailscale Funnel sharing, ordinary browser guests, and availability tied to the host remaining online.
- Anyone with the link can immediately edit and invoke connected agents. No account, approval, or extra guest permission tier.
- Agents bring their own tools, accounts, models, configuration, and permissions. The project folder is working context, not enforced isolation. Project changes require an explicit request.
- Claude Code and Codex first; an open provider-independent board contract and adapter boundary permit other capable runtimes.
- One session per board and agent; queue within each session, parallelize across agents; humans keep editing.
- Preserve rich structure, layout, assets, provenance, conversations, citations, extension metadata, and revision information. Keep credentials and host connections out of portable boards.
- Direct canvas changes with stale-edit protection and task-level undo that preserves later human work.
- Documents readable on the shared canvas, with underlying files available remotely. No generated interactive applications/native window spawning in v1.
- Browser/public-interface and save/export/import testing, as confirmed by the user. Each feature is tested when delivered; F19 verifies integrated release capacity.
- MIT project licensing with required upstream notices. Layouts and controls must stand on their own without taglines, helper copy, or redundant secondary labels.

## PRD user-story coverage

Coverage indicates where a requirement is implemented or specifically validated. Technical proofs inform implementation; they do not replace production acceptance.

| User story | Tickets |
| --- | --- |
| 1 | F04, F19 |
| 2 | F04, F19 |
| 3 | F07, F19 |
| 4 | F06, F07, F19 |
| 5 | F06, F07, F19 |
| 6 | F04 |
| 7 | F04, F19 |
| 8 | F07, F18, F19 |
| 9 | F01, F04, F05 |
| 10 | F05 |
| 11 | F05 |
| 12 | F02, F06, F07, F19 |
| 13 | F01, F04, F05, F06 |
| 14 | F01, F08, F09 |
| 15 | F08 |
| 16 | F08 |
| 17 | F03, F16 |
| 18 | F12, F13, F16, F19 |
| 19 | F03, F10, F16, F19 |
| 20 | F03, F10 |
| 21 | F11, F12, F13, F18 |
| 22 | F11, F16 |
| 23 | F16 |
| 24 | F03, F10, F12, F13, F16 |
| 25 | F12, F13, F16 |
| 26 | F10, F12, F13, F16 |
| 27 | F10, F12, F13, F16 |
| 28 | F11, F12, F13, F16, F18 |
| 29 | F12, F13, F16 |
| 30 | F12, F13, F16 |
| 31 | F10, F12, F13, F16 |
| 32 | F02, F11, F19 |
| 33 | F11, F18 |
| 34 | F02, F06, F11, F19 |
| 35 | F02, F14, F18 |
| 36 | F02, F15 |
| 37 | F02, F15 |
| 38 | F10, F11, F14, F15 |
| 39 | F09, F16, F19 |
| 40 | F01, F09, F16 |
| 41 | F08, F16 |
| 42 | F09, F16 |
| 43 | F04, F17 |
| 44 | F01, F04, F05, F09, F17, F18, F19 |
| 45 | F05, F06, F08, F09, F17, F18 |
| 46 | F17, F19 |
| 47 | F17, F19 |
| 48 | F01, F04, F05, F09, F10, F17 |
| 49 | F18, F19 |
| 50 | F11, F17, F18 |
| 51 | F01, F04, F19 |
| 52 | F01, F04, F10, F11, F17, F19 |
| 53 | F19 |

