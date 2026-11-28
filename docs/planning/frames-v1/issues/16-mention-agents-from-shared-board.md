# F16 — Turn shared-board agent mentions into visible work

Published: [#16](https://github.com/rojzzzzz/FRAMES/issues/16).

**GitHub label:** ready-for-agent. Work starts only when the blocking issues are resolved.

## What to build

Complete the user-facing flow: a remote collaborator mentions Claude Code or Codex on an item or selection, the confirmed context contract supplies the instruction, and the agent publishes its explanation or generated content on the shared board.

## Acceptance criteria

- [ ] Anyone with the shared link can address either connected agent without sign-in, host approval, or a separate agent permission role.
- [ ] Mention dispatch implements the user-confirmed F03 context contract and its acceptance scenarios; no implicit context policy is substituted.
- [ ] Explanations remain attached to the request; diagrams, images, and documents appear nearby with references back to it.
- [ ] Remote teammates can read generated research on the canvas and download its underlying artifact and available assets.
- [ ] The workflow uses only capabilities supplied by the selected agent; missing tools or failures are visible rather than simulated by a FRAMES-operated service.
- [ ] An explicit project-change request can use existing permitted native tools, while a research/discussion scenario does not itself request project modification.
- [ ] Browser/public-interface tests cover guest initiation, both adapters, queued and parallel work, attribution, stale edits, and task undo.
- [ ] A live remote smoke test proves the complete path through Funnel after prerequisites are configured.

## Blocked by

- [F03 — Resolve agent context selection when the user reopens Q13](03-deferred-agent-context-decision.md)
- [F07 — Join and edit through a Tailscale Funnel link](07-share-through-tailscale-funnel.md)
- [F12 — Connect Claude Code without changing its tools or permissions](12-connect-claude-code.md)
- [F13 — Connect Codex without changing its tools or permissions](13-connect-codex.md)
- [F15 — Undo one agent task while preserving subsequent human work](15-undo-agent-task-selectively.md)

## Scope boundaries

The context contract is [ADR 0003](../../../adr/0003-agent-context-selection.md), including its acceptance scenarios. No generated interactive applications or native UI program spawning are included.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 17, 18, 19, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 39, 40, 41, 42. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

