import { expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { historyMark, joinUpdate, updateSince } from '../src/domain/board-update';
import { adoptBrowser } from '../src/domain/host-identity';
import { object } from './helpers';

const owner = { id: 'owner', name: 'Host', kind: 'human' } as const;
const create = (board: Board, id: string, now?: string) => applyRequest(board, { id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] }, 'owner', now);
const wire = (value: unknown) => JSON.stringify(value);

it('sends only the changes after the ones a board has, which rebuild the whole board', () => {
  const held = create(create(createBoard('Plan', owner), 'one'), 'two');
  const latest = create(create(held, 'three'), 'four');

  const sent = wire(updateSince(latest, historyMark(held)));

  expect((JSON.parse(sent) as Board).history.map(entry => entry.id)).toEqual(['add-three', 'add-four']);
  expect(joinUpdate(sent, held)).toEqual(latest);
});

it('sends the whole board to someone whose last change is not in its history', () => {
  const shared = create(createBoard('Plan', owner), 'one');
  const latest = create(create(shared, 'two'), 'three');
  const elsewhere = create(shared, 'other');
  const sameRequestAnotherTime = create(shared, 'two', '2020-01-01T00:00:00.000Z');
  const ahead = create(create(latest, 'four'), 'five');

  for (const held of [elsewhere, sameRequestAnotherTime, ahead, createBoard('Empty', owner)]) {
    const sent = wire(updateSince(latest, historyMark(held)));
    expect(JSON.parse(sent)).toEqual(latest);
    expect(joinUpdate(sent, held)).toEqual(latest);
  }
});

it.each(['', '0', '-1', 'NaN', '1', '1 ', '99999999999999999999 x y', '1.5 a b', '__proto__'])('sends the whole board for the mark %j, which names no change', mark => {
  const board = create(createBoard('Plan', owner), 'one');
  expect(updateSince(board, mark)).toBe(board);
});

it('sends no history to someone who already has all of it', () => {
  const board = create(createBoard('Plan', owner), 'one');
  const sent = wire(updateSince(board, historyMark(board)));
  expect((JSON.parse(sent) as Board).history).toEqual([]);
  expect(joinUpdate(sent, board)).toEqual(board);
});

it('refuses an update that does not continue the held history', () => {
  const held = create(create(createBoard('Plan', owner), 'one'), 'two'), latest = create(held, 'three');
  const sent = wire(updateSince(latest, historyMark(held)));

  expect(joinUpdate(sent, create(held, 'other'))).toBeUndefined();
  expect(joinUpdate(sent, createBoard('Another board', owner))).toBeUndefined();
  expect(joinUpdate(sent, { ...held, id: 'another-board' })).toBeUndefined();
});

it('refuses an update once the host rewrote who made the earlier changes', () => {
  const ana = 'browser-3f2b8c1e7d4a';
  const start = createBoard('Plan', owner);
  const joined = { ...start, participants: { ...start.participants, [ana]: { id: ana, name: 'Ana', kind: 'human' as const } } };
  const held = applyRequest(joined, { id: 'by-ana', commands: [{ type: 'create', object: object('one') }] }, ana);
  const latest = create(adoptBrowser(held, ana), 'two');

  expect(joinUpdate(wire(updateSince(latest, historyMark(held))), held)).toBeUndefined();
});

it('refuses an update that makes no valid board with the held changes, so the whole board is read instead', () => {
  const held = create(createBoard('Plan', owner), 'one'), latest = create(held, 'two');
  const update = updateSince(latest, historyMark(held));

  // Such as an older entry the host's file no longer has in the same form.
  expect(joinUpdate(wire(update), { ...held, history: held.history.map(entry => ({ ...entry, actorId: 'someone-else' })) })).toBeUndefined();
  expect(joinUpdate(wire({ ...update, history: null }), held)).toBeUndefined();
});

it('rejects an invalid board sent whole', () => {
  const held = create(createBoard('Plan', owner), 'one');
  expect(() => joinUpdate(wire({ ...create(held, 'two'), order: [] }), held)).toThrow('Object stacking order does not match the board.');
  expect(() => joinUpdate('null', held)).toThrow('Unsupported board format or version.');
});
