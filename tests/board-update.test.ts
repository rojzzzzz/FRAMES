import { expect, it } from 'vitest';
import { applyRequest, createBoard, freezeBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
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

it('sends layer changes that undo the same for the browser as for the host', () => {
  const held = freezeBoard(create(create(create(createBoard('Plan', owner), 'one'), 'two'), 'three'));
  const moved = applyRequest(held, { id: 'move', commands: [{ type: 'order', order: ['three', 'one', 'two'], expected: held.orderRevision }] }, 'owner');
  const latest = applyRequest(moved, { id: 'remove', commands: [{ type: 'delete', objectId: 'one', expected: 1, incarnation: 1 }] }, 'owner');

  const sent = wire(updateSince(latest, historyMark(held)));
  expect((JSON.parse(sent) as Board).history.map(entry => entry.effects.at(-1))).toEqual([
    { target: 'order-change', before: { exists: true, value: [[2, 'three']] }, after: { exists: true, value: [[0, 'three']] }, beforeVersion: 3 },
    { target: 'order-change', before: { exists: true, value: [[1, 'one']] }, after: { exists: true, value: [] }, beforeVersion: 4 },
  ]);
  const joined = joinUpdate(sent, held)!;
  expect(joined).toEqual(latest);

  const back = applyRequest(joined, { id: 'undo-remove', commands: [], revert: 5, expectedRevision: 5 }, 'owner');
  expect(back.order).toEqual(['three', 'one', 'two']);
  expect(applyRequest(back, { id: 'undo-move', commands: [], revert: 4, expectedRevision: 6 }, 'owner').order).toEqual(['one', 'two', 'three']);
});

it('never rewrites held whole lists while joining, even ones that opening a file would convert', () => {
  const plain = create(create(createBoard('Plan', owner), 'one'), 'two');
  const whole = (before: string[], after: string[], beforeVersion: number) => ({ target: 'order', before: { exists: true, value: before }, after: { exists: true, value: after }, beforeVersion });
  const old = JSON.parse(serializeBoard(plain)) as Board;
  Object.assign(old.history[0]!.effects, { 1: whole([], ['one'], 0) });
  Object.assign(old.history[1]!.effects, { 1: whole(['one'], ['one', 'two'], 1) });
  expect(parseBoard(JSON.stringify(old)).history[0]?.effects[1]?.target).toBe('order-change');

  const held = freezeBoard(old), latest = create(held, 'three');
  const joined = joinUpdate(wire(updateSince(latest, historyMark(held))), held)!;
  expect(joined).toEqual(latest);
  expect(joined.history[0]).toBe(held.history[0]);
  expect(joined.history[0]?.effects[1]).toEqual(whole([], ['one'], 0));
});

it('joins changes to a board whose whole lists opening a file cannot convert', () => {
  const plain = create(create(createBoard('Plan', owner), 'one'), 'two');
  const edited = JSON.parse(serializeBoard(plain));
  edited.history[0].effects[1] = { target: 'order', before: { exists: true, value: ['elsewhere'] }, after: { exists: true, value: ['gone'] }, beforeVersion: 0 };
  const held = freezeBoard(parseBoard(JSON.stringify(edited))), latest = create(held, 'three');
  expect(held.history[0]?.effects[1]?.target).toBe('order');

  const joined = joinUpdate(wire(updateSince(latest, historyMark(held))), held)!;
  expect(joined).toEqual(latest);
  expect(joined.history[0]).toBe(held.history[0]);
});
