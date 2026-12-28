# ADR 0010 - The Host is the board's only moderator

Status: Proposed, 2026-12-23. Covers DF-02 and DF-03.

## Context

The member list and the @ suggestions keep everyone who ever joined. Removing them is the first destructive board management action, so who may do it has to be decided first.

| Policy | For | Against |
| --- | --- | --- |
| Every collaborator is a moderator | Nothing to appoint or store; anyone can tidy the list | Anyone holding the Share link can remove everyone else, and the Host cannot prevent it |
| The Host, plus moderators the Host appoints | Trusted people can tidy the list without the Host | Needs roles, their persistence, grant and revoke controls, and rules for a moderator who is removed or returns |
| The Host only | One rule the server can already enforce; no roles to store or recover | Nobody else can tidy the list |

## Decision

**The Host is the only moderator, for now.** The board only exists while the Host's PC runs it, so a moderator is always present, and nothing needs appointing. Appointing can be added later: the check is one `who` value on two routes, and no saved data assumes there is only one moderator.

- The only moderator action is removing past members, one by one or all at once. Removing someone who is online, rotating the Share link, clearing the board and resetting agents are not part of it.
- The server enforces it in [access.ts](../../src/server/access.ts): both routes are `who: 'host'`, with the same Origin and `X-Frames-Board` checks as the agent settings. A guest is not shown the action.
- Removing takes a person off the member list and the @ suggestions, after a reload or a restart too. Their notes, drawings, messages, history and name and icon on past work stay. Their name and icon stay taken.
- It is not a ban. The same browser opening the Share link comes back as the same participant and is on the list again.
- The server checks who is online when the removal runs, not when the Host opened the dialog. Whoever reconnected is kept, and the dialog says who.
- The Host and agents are never listed or removed.
- Agents get no tool, prompt text or other way to remove anyone. Agents see no member list, so nothing about what they are sent changes.

## Online and last seen

Online means the participant's board polled the Host in the last 15 seconds. It comes from open connections in the running Host, never from saved data: after a restart nobody is online until they poll. An open board polls every 750 ms, a background tab about once a second, and a Share-link request may take its full 3-second timeout, so 15 seconds rides out several missed polls while someone who closed their tab is past almost at once. A laptop asleep or a tab the browser froze counts as past; if removed, it is back on its next poll.

The last-seen time is the last poll, written to `.frames/members.json` at most once a minute for each person and again when the Host stops, so only a Host that was killed comes back with a time up to a minute early. Someone with no recorded poll, such as anyone who joined before this existed, shows the time of their last board change.

## Who is online now (DS-01)

The top bar and the @ list show the same presence, on the same 15-second window:

- The board poll carries the IDs of everyone online in a header (`X-Frames-Online`), latest arrival first. No request was added, and every browser is told, guests included.
- The Host counts as online while their open board polls. Only a poll that names the board and revision it has counts, so a plain read of the board, as a script makes it, does not. A program on this PC that sends that same poll counts as the Host. The Host still has no last-seen time and is never removed.
- A browser that cannot reach the Host shows nobody.
- Agents are not online or offline: the top bar shows one only while a run of it is active.

## Consequences

- The board format, history and undo do not change. Removal is host state beside the board, like cleared messages and debate votes.
- A `.frames` archive does not carry it: an imported board lists everyone again.
- The board poll carries the removed IDs in a header, so no request was added to it. The Host's browser asks for the member list only when Preferences opens.
