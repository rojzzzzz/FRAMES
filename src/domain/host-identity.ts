import { applyRequest, type Board, type ChangeRequest } from './board.ts';

/** What anyone at the local address without the host credential is told. */
export const HOST_LINK_NEEDED = 'Press Enter in the FRAMES terminal, then open the new link.';
/** When the local address began to act as Host (CR-37). No browser there has made a participant of its own since. */
const HOST_IDENTITY_SINCE = '2026-12-07T19:54:53.000Z';

/**
 * Whether `browserId` was on the board before the local address acted as Host. Only such a participant can be the host's own
 * browser; anyone newer joined through the Share link, whichever browser now holds their cookie.
 */
export const predatesHostIdentity = (board: Board, browserId: string) =>
  board.history.some(entry => entry.actorId === browserId && entry.timestamp < HOST_IDENTITY_SINCE);

/** The name the host's participant has until someone changes it. */
const DEFAULT_HOST_NAME = 'Host';

/** `value` with every string equal to `from` replaced by `to`, and no list naming the same participant twice. */
function repoint(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) {
    const items = value.map(item => repoint(item, from, to));
    return items.every(item => typeof item === 'string') ? [...new Set(items)] : items;
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, repoint(item, from, to)]));
  return value;
}

/**
 * The board with the person `browserId` already was, in the browser now signed in as Host, merged into the Host participant:
 * everything they did stays, now attributed to Host, who takes their name and icon unless the host already chose their own.
 * The old name stays in the history, so mentions of it still resolve. Anyone else, and the Host itself, is left alone.
 */
export function adoptBrowser(board: Board, browserId: string): Board {
  const browser = board.participants[browserId];
  if (!browser || browser.kind !== 'human' || browserId === board.ownerId) return board;
  const { [browserId]: _gone, ...participants } = board.participants;
  const merged = repoint({ ...board, participants }, browserId, board.ownerId) as Board;
  // A valid board has its owner; the early return prevents removing that participant.
  const owner = merged.participants[board.ownerId]!;
  const commands: ChangeRequest['commands'] = [];
  if (owner.name === DEFAULT_HOST_NAME && browser.name !== owner.name) commands.push({ type: 'rename', participantId: owner.id, name: browser.name });
  if (browser.icon !== undefined && browser.icon !== owner.icon) commands.push({ type: 'icon', participantId: owner.id, icon: browser.icon, ifFree: true });
  return commands.length ? applyRequest(merged, { id: `host-adopts-${browserId.slice(-12)}`, commands }, owner.id) : merged;
}
