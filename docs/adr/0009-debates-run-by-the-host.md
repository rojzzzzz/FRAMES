# ADR 0009 - Debates are run by the host

Status: Proposed, 2026-12-19. Covers IX-15.

## Context

Two agents argue a question on the board and everyone votes. An agent that hands work to another agent is limited to `MAX_AGENT_HOPS` (2), so a debate cannot be a chain of mentions, and it needs 4 or 6 turns that cannot be exceeded by a restart, a retry or a repeated request.

## Decision

- The host runs the debate. It reads a person's message that starts `@Agent debate @Agent <question>` (or `@Agent debate <question>` when one agent is connected, who then argues both sides), starts each turn itself and counts it in `.frames/debates/` before the agent is asked. The hop limit stays as it is.
- An agent answers a debate turn with one JSON object. The host checks it, keeps what fits the turn's limits, drops evidence whose source is not a real board object, and writes the objects with `changeAgent`, so they are attributed to the agent and can be moved or deleted like any others.
- Sizes come from the fitted text sizes in `src/domain/debate-layout.ts`, so notes do not overlap at real lengths.
- Votes, who asked and the result are host state, not board history: they are not undoable, and they are not carried in an archive. The board format does not change.
- A turn that fails, cannot be read, cannot be placed or was interrupted by a restart halts the debate and opens the vote with what is posted. Only the asker can end the vote or stop the debate; the host enforces it.

## Consequences

- No agent tool, no change to ordinary mention prompts. The debate prompt exists only in debate turns.
- Stopping cannot kill an agent that is already answering: its answer is discarded.
- An imported archive keeps the debate's objects but not its votes.
