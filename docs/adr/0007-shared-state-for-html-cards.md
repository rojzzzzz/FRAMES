# ADR 0007 — HTML cards share one live store

Status: Accepted by the user, 2026-12-11. Not shipped yet; covers IX-07 and IX-08. Partly supersedes [ADR 0005](0005-html-cards-run-scripts.md): its isolation "from other collaborators" now allows one shared store per card. Every other isolation in ADR 0005 stands.

## Context

Agents answer requests such as "help us pick a name" with interactive HTML cards: polls, decision wheels, scoreboards. ADR 0005 gives each collaborator their own storage in a card, so each person sees only their own vote, and only the person who spins a wheel sees where it lands. Group play needs state that everyone running the card sees.

Native poll and wheel objects would cover only the games FRAMES builds. Keeping cards single-player would rule out the group interactions agents are meant to create.

## Decision

### One shared store per card

A running HTML card gets a key-value store that it shares with everyone running the same card. Changes reach every running copy live. Personal card storage (`localStorage`) stays as ADR 0005 describes.

The store belongs to the card's object and incarnation, not to its source file. Editing the card's source, such as an agent fixing a typo in a poll, keeps the votes. Removing the card removes its store, and undoing the removal does not bring it back.

### Who reads and writes

| Who | Access |
| --- | --- |
| A collaborator who joined the board | Read and write |
| A guest who has not joined | Read, by running the card read-only |
| An agent | Read, through `read_objects` |

Agents do not write shared state until a need for it appears. Running a card today requires a participant cookie ([HTML apps](../board-format.md#html-apps)); guests who have not joined may now run cards read-only.

### Concurrent writes

Writes are key by key, and the last write to a key wins. Each participant also owns keys that only they can write, and the host enforces that. A poll keeps each vote in its voter's own key and counts them for display, so simultaneous votes are never lost and nobody can vote on someone else's behalf.

The API in the card is:

| Call | Effect |
| --- | --- |
| `shared.get(key)` | The value of a shared key; with no key, `{ keys, owned }`, where `owned` maps each participant ID to the value that participant set |
| `shared.set(key, value)` | Writes a shared key |
| `shared.mine.set(value)` | Writes the current participant's own key |
| `shared.onChange(listener)` | Called when any shared or owned value changes |

### Identity

A running card learns the current participant's ID, name and icon, and the same for the owner of each participant-owned key. Everyone on the board can already see these. Cookies, the agent secret, board contents and the network stay out of reach, as ADR 0005 requires.

### Lifetime

Shared state survives host restarts and travels with the board when it is exported. It is not part of board history or undo: votes and spins would flood the history, and undoing a vote means nothing. It is board data kept beside `board.json`, outside history. Unlike personal card storage, it is kept with the board, and the board's export includes it.

### Limits

- 64 KiB of JSON per card.
- 10 writes a second for each participant in each card. The host drops writes beyond that and returns an error the app can see.

### Run stays manual

A card still starts as a static preview, and live state is shown only to people who press **Run**. The `html-apps` guide asks agents to put the question and the options in the preview so that it invites people to run the card.

## Consequences

- Polls, wheels, voting and scoreboards work as HTML cards, with no new object types.
- The host relays live changes to running cards and enforces key ownership, size and write rate for each card.
- A card is still sandboxed: no network, no board access, no other cards' stores.
- Until IX-07 ships, [HTML apps](../board-format.md#html-apps), the `html-apps` guide and `read_objects` still describe storage as personal only.
- Making cards that use shared state run automatically needs a new decision.
