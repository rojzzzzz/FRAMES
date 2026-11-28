# F03 — Resolve agent context selection when the user reopens Q13

Published: [#3](https://github.com/rojzzzzz/FRAMES/issues/3).

**State:** Reopened and decided by the user on 2026-11-28. Decision: [ADR 0003](../../../adr/0003-agent-context-selection.md).

## What to build

Keep Q13 visible as a deferred product decision: how an agent receives and retrieves relevant board and project information for a request. The user explicitly asked to investigate this later. This issue must remain held until the user resumes that conversation.

## Acceptance criteria

- [ ] Until the user explicitly reopens Q13, this issue remains deferred and no context-policy investigation or implementation is started under it.
- [ ] When reopened, investigate concrete context-delivery options and their implications using evidence rather than asking the user for discoverable facts.
- [ ] Present the policy choices to the user and record their confirmed decision, including explicit attachments, automatic selection, on-demand retrieval, and treatment of project context where applicable.
- [ ] Record observable acceptance scenarios and the context contract needed by mention dispatch, without changing the approved agent tools or permission model.
- [ ] The resulting decision is linked from downstream mention integration. Merely recording an origin object does not count as selecting a context policy.

## Blocked by

None — no prerequisite tickets.

## Scope boundaries

Held decision gate, not an immediately actionable implementation ticket. Proposed label: needs-info, without ready-for-agent. Do not substitute whole-board, nearby-region, or automatic project-scan defaults.

## PRD coverage

[FRAMES v1 PRD](../../../PRD.md), user stories 17, 19, 20, 24. Story references identify relevant scope and validation; they do not claim that this draft or a technical proof completes the production feature.

