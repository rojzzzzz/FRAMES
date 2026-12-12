import { expect, it } from 'vitest';
import { applyRequest, createBoard } from '../src/domain/board';
import { adoptBrowser } from '../src/domain/host-identity';

const browser = 'browser-profile-abcdef0123456789';
function room(owner = 'Host') {
  const board = createBoard('Room', { id: 'host', name: owner, icon: 'stamps/star', kind: 'human' });
  board.participants[browser] = { id: browser, name: 'Ana', icon: 'faces/wink', kind: 'human' };
  board.participants['bot'] = { id: 'bot', name: 'Assistant', kind: 'agent' };
  return board;
}

it('merges the old human profile, coalescing mentions but preserving repeated values in mixed data', () => {
  const initial = room();
  initial.extensions = { data: ['keep', 7, 7, null, 'keep'] };
  const board = applyRequest(initial, { id: 'ask', commands: [{ type: 'discuss', discussion: {
    id: 'thread', objectId: null, message: { id: 'message', text: 'Hi', mentions: [browser, 'bot', 'host'] },
  } }] }, browser);
  const merged = adoptBrowser(board, browser);
  expect(merged.participants).toEqual({
    host: { id: 'host', kind: 'human', name: 'Ana', icon: 'faces/wink' }, bot: initial.participants['bot'],
  });
  expect(merged.discussions[0]?.messages).toMatchObject([{ authorId: 'host', mentions: ['host', 'bot'] }]);
  expect(merged.history.map(entry => [entry.id, entry.actorId])).toEqual([['ask', 'host'], ['host-adopts-ef0123456789', 'host']]);
  expect(merged.extensions).toEqual({ data: ['keep', 7, 7, null, 'keep'] });
  expect(board.participants[browser]?.name).toBe('Ana');
});

it('keeps an owner’s chosen name and skips an icon that a third participant holds', () => {
  const board = room('Rob');
  board.participants['other'] = { id: 'other', kind: 'human', name: 'Lee', icon: 'faces/wink' };
  expect(adoptBrowser(board, browser).participants['host']).toEqual({ id: 'host', kind: 'human', name: 'Rob', icon: 'stamps/star' });
});

it.each([{}, { icon: 'stamps/star' }])('avoids a spurious edit for a matching name and no new icon (%j)', profile => {
  const board = room();
  board.participants[browser] = { id: browser, name: 'Host', kind: 'human', ...profile };
  const merged = adoptBrowser(board, browser);
  expect(merged.history).toEqual([]);
  expect(merged.participants[browser]).toBeUndefined();
});

it.each(['host', 'bot', 'missing'])('leaves the board untouched for %s', id => {
  const board = room();
  expect(adoptBrowser(board, id)).toBe(board);
});
