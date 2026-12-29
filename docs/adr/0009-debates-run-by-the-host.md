# ADR 0009 - Debates are run by the host

Status: Proposed, 2026-12-19. Covers IX-15 and IX-18.

## Context

Two agents argue a question on the board and everyone votes. An agent that hands work to another agent is limited to `MAX_AGENT_HOPS` (2), so a debate cannot be a chain of mentions, and it needs 4 or 6 turns that cannot be exceeded by a restart, a retry or a repeated request.

## Decision

- The host runs the debate. It reads a person's message that starts `@Agent debate @Agent <question>` (or `@Agent debate <question>` when one agent is connected, who then argues both sides), starts each turn itself and counts it in `.frames/debates/` before the agent is asked. The hop limit stays as it is.
- An agent answers a debate turn with one JSON object. The host checks it, keeps what fits the turn's limits, drops evidence whose source is not a real board object, and writes the objects with `changeAgent`, so they are attributed to the agent and can be moved or deleted like any others.
- Sizes come from the fitted text sizes in `src/domain/debate-layout.ts`, so notes do not overlap at real lengths.
- An agent can also start a debate with the `start_debate` tool, for a request in ordinary words. The tool works only while the agent answers a person's message (the run's `taskId`, like `suggest_replies`) and never from another agent's message or from inside a debate turn. The message's author is the asker, the message's ID is the debate's ID, so one message starts at most one debate however often or by whichever agent it is called, and the host still runs every turn. The agent that called it argues the first side. The hop limit is untouched, because the host, not an agent hand-off, starts each turn.
- Votes, who asked and the result are kept in the host's debate records outside board history. Undo does not change them. DT-06 updates the archive decision. [Archive version 3](../archive-format.md#version-3-debate-votes-and-results) carries debates with voting open or closed, including voter attribution and any result. The board document format stays the same.
- A turn that fails, cannot be read, cannot be placed or was interrupted by a restart halts the debate and opens the vote with what is posted. Only the asker can end the vote or stop the debate; the host enforces it.

## Consequences

- The debate prompt exists only in debate turns. Ordinary mentions carry one sentence for debates: a request to debate a question with another agent means calling `start_debate`, not arguing in the chat, and merely mentioning a debate is not a request.
- Stopping cannot kill an agent that is already answering: its answer is discarded.
- The imported board uses its saved participant IDs to show who voted for each side. It can display the result without replaying any turns.
