# ADR 0003 — Agent context selection (Q13)

Status: Accepted by the user, 2026-11-28. Resolves Q13 / F03 ([#3](https://github.com/rojzzzzz/FRAMES/issues/3)).

## Context

Each board/agent pair has one long-lived agent session, and requests to it queue in the same conversation (PRD stories 21 and 33). Whatever FRAMES sends with a mention stays in that session for every later request, so context sent on each mention keeps accumulating. The user's main constraint is to keep agent context as small as possible.

Everyone with the board link can already see the whole board, so letting the agent read any board object exposes nothing new. Project files are on the host. The agent already works in the project folder through its own tools and permissions, and FRAMES must not widen those permissions.

## Options considered

The Q13 discussion on 2026-11-28 compared five ways of supplying board context to a mention.

| Option | Benefit | Cost |
| --- | --- | --- |
| Selection only | Gives self-contained requests a small, predictable payload. | The agent has to search for related work and may miss it. |
| Selection plus an outline on every mention | Gives the agent an immediate map of the board. | The outline grows with the board and accumulates in the session with repeated mentions. The discussion also considered capping it to section and object titles and resending it only after the board changes. |
| Selection plus nearby objects | May include related work without a tool call. | Proximity guesses at relevance, so the payload can include unselected material and is harder to predict. |
| Whole board | Gives the agent all board context immediately. | Each mention adds a payload that grows with the board. |
| Origin, selection, explicit attachments and a one-line hint, with further reads on demand | Gives the agent the collaborator's chosen context and a way to discover more while keeping repeated payloads small. | Related work outside the payload takes an extra tool call. Capped, paged results limit how much a read adds to the session. |

The user chose the last option. Project files stay with the agent's native tools and existing permissions. This keeps host files out of the mention payload and leaves the agent to discover relevant files or follow a reference in the request. The comparison was qualitative. F16 measures the payload and tool limits.

## Decision

FRAMES sends the minimum with a mention. The agent fetches everything else when it needs it.

### Sent with every mention

| Field | Content |
| --- | --- |
| Request | Stable request ID, request text, requesting participant, addressed agent |
| Origin | Full content of the object the mention is attached to |
| Selection | Full content of the selected objects, within the selection budget |
| Attachments | Selected board documents and images, including Markdown or HTML source, within the attachment limits |
| Board hint | One line: board revision, object count and section names, capped (for example `rev 418 · 112 objects · 6 sections: Roadmap, Risks, … +2 more`) |

If the selection is over the budget, the remaining selected objects are sent as outline entries (ID, type, title). The payload says the selection was truncated. The budget is a documented constant, set and measured in F16.

### Attaching files to a mention (AG-17, 2026-12-04)

Selection is the attach action. Select board documents or images, choose **Discuss** on one of the selected objects, then send a message mentioning an agent. Discuss captures the chosen objects: the object under the pointer is the origin and the others accompany each message sent from that view. Changing the canvas selection does not change that captured set or a saved request. Opening a discussion another way sends no selection. There is no separate attach button or attachment list to manage in the composer.

Selected documents and images enter `attachments`; other selected objects enter `selection`. The discussion's origin enters `origin` and is not duplicated in either list. Unselected files are not attached. Existing attachment count, source and total payload limits still apply; omitted entries remain discoverable by ID.

This keeps one way to choose board context for a mention. A separate attach action would create two sets of chosen objects and require people, adapters and agents to distinguish them without adding a capability needed here. Files must already be board documents or images; this decision does not add a host-file picker or change the agent's native file permissions.

### Follow-up object context (AG-28, 2026-12-11)

Follow-ups also receive `priorObjects`: current bodies of objects created for earlier requests in the same discussion, newest first, within 16,000 characters. Objects already present as origin or selection are excluded. Remaining objects are outline entries that can be read by ID. This extends the minimal context decision to make references such as "the image" survive session restarts without sending earlier conversation text or unrelated work. The total payload cap still applies; prior bodies are shed before explicitly selected attachments.

### Available on request through the board tool contract (F10)

- **Board outline:** IDs, types, titles, section membership and connections. No object bodies. Paged, with a capped page size.
- **Read objects:** full content of any objects by ID, from the current board.
- **Search board:** text search over the current board, returning outline entries and a capped result count.

All results are size-capped and paged. Reads include the revision so later edits can carry stale-edit preconditions (F14).

### Never sent by FRAMES

- The whole board, a full outline, or a nearby or connected region, unless the agent asks for it.
- Earlier conversation turns, except the single message explicitly selected when replying with a mention (WB-24). The dedicated session already holds them.
- Project files or a summary of the project. The agent reads project files with its own tools and its existing permissions. Attachments are limited to board objects and board artifacts, so a remote collaborator cannot push host files into a request.

## Consequences

- A self-contained request costs only the origin, the selection, the attachments and about one line.
- When the agent needs more, it makes one extra tool call, and that content enters the session only then.
- Agents need clear instructions that the outline, read and search tools exist. F16 adds this to the instructions each adapter delivers.
- Whether a request uses project files depends on the request and the agent. FRAMES does not try to guess which files are relevant.

## Acceptance scenarios

1. **Self-contained request:** Mention an agent on one sticky note. The payload contains that note, the request and the board hint, and no other object bodies.
2. **Following related work:** Mention an agent on a shape that has a connector to a note outside the selection. The agent finds the note through the outline or search tools and reads it. The payload itself did not contain the note.
3. **Selection as attachment:** Select a Markdown document and another object on the board, choose **Discuss** on the other object, and send a mention. The document's source is in `attachments`; unselected documents are absent. A selected document that is also the discussion origin appears only in `origin`.
4. **Repeated mentions:** Send several mentions to the same agent session. No payload contains a full outline or a whole board. Each payload is the origin, the selection, the attachments and the hint.
5. **Oversized selection:** Select more than the budget allows. Bodies fit within the budget, the rest are listed as outline entries, and the truncation is flagged. The agent can read the rest by ID.
6. **Hint cap:** On a board with many sections, the hint stays within its cap and reports how many sections were left out.
7. **Project files:** Ask about a project file from the board. The payload contains no project file content. The agent reads the file with its own tools under its existing permissions, and a denial is reported on the board.
8. **Remote attachment boundary:** A remote collaborator can attach board objects and board artifacts but cannot attach host files.
9. **Bounded reads:** Outline, read and search results respect their caps and page with a continuation, so even a large board never arrives in one response.

## Not covered

F16 set and measured the selection budget, attachment limits, hint cap and page sizes; [mentioning agents](../agent-tools.md#mentioning-agents) records them. Explicit attachments are the board documents and images among the selected objects. Agent tools and the permission model stay as the PRD approved them; [ADR 0004](0004-agent-tool-contract.md) records the one approval a mention run adds, for the board tools.
