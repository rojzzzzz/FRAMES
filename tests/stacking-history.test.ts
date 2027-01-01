import { expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyRequest, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { create, room, save, wholeLists } from './board-fixtures';
import { object } from './helpers';

const undo = (board: Board, revert = board.revision) =>
  applyRequest(board, { id: `undo-${board.revision}`, commands: [], revert, expectedRevision: board.revision }, 'host');
const stack = (...ids: string[]) => save(room(), ids.map(id => create(object(id))));
const layers = (board: Board, order: string[]): Command => ({ type: 'order', order, expected: board.orderRevision });
const remove = (board: Board, id: string): Command => {
  const { incarnation, revision } = board.objects.find(o => o.id === id)!;
  return { type: 'delete', objectId: id, incarnation, expected: revision };
};
const orderEffects = (board: Board) => board.history.at(-1)!.effects.filter(e => e.target === 'order' || e.target === 'order-change');

it('records where the changed objects sat and sit, not the whole stack', () => {
  const board = stack('a', 'b', 'c', 'd');
  expect(orderEffects(save(board, [create(object('e'))]))).toEqual([
    { target: 'order-change', before: { exists: true, value: [] }, after: { exists: true, value: [[4, 'e']] }, beforeVersion: 1 },
  ]);
  expect(orderEffects(save(board, [remove(board, 'b')]))).toEqual([
    { target: 'order-change', before: { exists: true, value: [[1, 'b']] }, after: { exists: true, value: [] }, beforeVersion: 1 },
  ]);
  expect(orderEffects(save(board, [layers(board, ['d', 'a', 'b', 'c'])]))).toEqual([
    { target: 'order-change', before: { exists: true, value: [[3, 'd']] }, after: { exists: true, value: [[0, 'd']] }, beforeVersion: 1 },
  ]);
  expect(orderEffects(save(board, [layers(board, ['b', 'c', 'd', 'a'])]))).toEqual([
    { target: 'order-change', before: { exists: true, value: [[0, 'a']] }, after: { exists: true, value: [[3, 'a']] }, beforeVersion: 1 },
  ]);
});

it('records only the moved objects when several move at once', () => {
  const board = stack('a', 'b', 'c', 'd', 'e', 'f', 'g');
  expect(orderEffects(save(board, [layers(board, ['a', 'f', 'c', 'd', 'b', 'e', 'g'])]))).toEqual([
    { target: 'order-change', before: { exists: true, value: [[1, 'b'], [5, 'f']] }, after: { exists: true, value: [[1, 'f'], [4, 'b']] }, beforeVersion: 1 },
  ]);
});

/** Saved by FRAMES at fd7a780, before `order-change`; `orders` is the stack after each entry. */
const older = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'whole-order-lists.json'), 'utf8')) as { orders: string[][]; board: any };

it('opens a board saved with whole lists, keeping every fact its history held', () => {
  expect(older.board.history.flatMap((e: any) => e.effects).filter((e: any) => e.target === 'order')).toHaveLength(12);
  const board = parseBoard(JSON.stringify(older.board));
  expect(serializeBoard(board)).not.toContain('"target": "order"');
  expect({ ...board, history: [] }).toEqual({ ...older.board, version: 2, history: [] });
  expect(board.history.map(({ effects: _, ...entry }) => entry)).toEqual(older.board.history.map(({ effects: _, ...entry }: any) => entry));
  expect(wholeLists(board)).toEqual(older.board.history.map((e: any) => e.effects));
  expect(parseBoard(serializeBoard(board))).toEqual(board);
});

it('undoes every change of a board saved with whole lists', () => {
  let board = parseBoard(JSON.stringify(older.board));
  // Entry 4 undid 3 and entry 5 redid it, so undoing 5 leaves the stack as 2 did.
  for (const [revision, left] of [[7, 6], [6, 5], [5, 2], [2, 1]] as const) {
    board = undo(board, revision);
    expect(board.order).toEqual(older.orders[left - 1]);
  }
  expect(undo(board, 1).order).toEqual([]);
});

it('leaves whole lists as they are, and still undoes them, where they do not lead to the stack after them', () => {
  const moved = stack('a', 'b', 'c'), saved = JSON.parse(serializeBoard(save(moved, [layers(moved, ['c', 'a', 'b'])])));
  const whole = (before: unknown, after: unknown) => ({ target: 'order', before: { exists: true, value: before }, after: { exists: true, value: after }, beforeVersion: 1 });
  const reopen = (effect: unknown) => { const copy = structuredClone(saved); copy.history[1].effects = [effect]; return parseBoard(JSON.stringify(copy)); };
  for (const effect of [whole(['a', 'b', 'c'], ['b', 'c', 'a']), whole(['a', 'b', 'c'], ['c', 'a']), whole(['a', 'b', 'c'], 'cab'), whole('abc', ['c', 'a', 'b']), whole([1, 2, 3], ['c', 'a', 'b'])]) {
    expect(reopen(effect).history[1]?.effects).toEqual([effect]);
  }
  const back = undo(reopen(whole(['a', 'b', 'c'], ['b', 'c', 'a'])));
  expect(back.order).toEqual(['a', 'b', 'c']);
  expect(back.orderRevision).toBe(3);
  expect(back.history[2]?.effects).toEqual([
    { target: 'order-change', before: { exists: true, value: [[0, 'c']] }, after: { exists: true, value: [[2, 'c']] }, beforeVersion: 2 },
  ]);

  // A change that does not fit stops the walk, so the older whole list before it stays.
  const mixed = structuredClone(saved);
  mixed.history[0].effects = [...mixed.history[0].effects.slice(0, 5), whole(['a', 'b'], ['a', 'b', 'c'])];
  expect(parseBoard(JSON.stringify(mixed)).history[0]?.effects[5]?.target).toBe('order-change');
  mixed.history[1].effects[0].after.value = [[1, 'c']];
  expect(parseBoard(JSON.stringify(mixed)).history[0]?.effects[5]?.target).toBe('order');
});

it('refuses saved places that are not ascending positions of object IDs', () => {
  const saved = JSON.parse(serializeBoard(stack('a', 'b')));
  const reopen = (value: unknown, side = 'after') => {
    const copy = structuredClone(saved);
    copy.history[0].effects[3][side] = { exists: true, value };
    return () => parseBoard(JSON.stringify(copy));
  };
  expect(reopen([[0, 'a'], [1, 'b']])).not.toThrow();
  for (const side of ['before', 'after']) for (const value of [null, 'b', ['a', 'b'], [[1]], [[-1, 'b']], [[0.5, 'b']], [['1', 'b']], [[1, 'not an id']], [[1, 'b', 2]], [[1, 'b'], [0, 'a']], [[1, 'b'], [1, 'a']], [[1, 'b'], [2, 'b']]]) {
    expect(reopen(value, side)).toThrow('Invalid structured history change.');
  }
  const absent = structuredClone(saved);
  absent.history[0].effects[3].before = { exists: false };
  expect(() => parseBoard(JSON.stringify(absent))).toThrow('Invalid structured history change.');
});

it('refuses to undo an order change that does not fit the stack', () => {
  const saved = JSON.parse(serializeBoard(stack('a', 'b')));
  for (const [side, value] of [['after', [[0, 'b']]], ['after', [[2, 'b']]], ['before', [[5, 'b']]]] as const) {
    const copy = structuredClone(saved);
    copy.history[0].effects[3][side].value = value;
    expect(() => undo(parseBoard(JSON.stringify(copy)))).toThrow(expect.objectContaining({ status: 409, message: 'This action cannot be undone.' }));
  }
});

/** One step: how many objects to add, which to remove, and a shuffle of what is left (or none). */
const step = fc.record({ add: fc.nat(3), remove: fc.array(fc.nat(20), { maxLength: 3 }), shuffle: fc.option(fc.array(fc.nat(1000), { minLength: 12, maxLength: 12 })), first: fc.boolean() });
it('undoing every change walks back through each earlier stack, and redoing walks forward again', () => {
  fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 5 }), steps => {
    let board = stack('a', 'b', 'c', 'd'), made = 0;
    const seen = [board.order];
    for (const { add, remove: gone, shuffle, first } of steps) {
      const removed = [...new Set(gone.map(n => board.order[n]).filter(id => id !== undefined))];
      const fresh = Array.from({ length: add }, () => `n${made++}`);
      const wanted = [...board.order.filter(id => first || !removed.includes(id)), ...(first ? [] : fresh)];
      if (shuffle) wanted.sort((a, b) => shuffle[a.charCodeAt(a.length - 1) % 12]! - shuffle[b.charCodeAt(b.length - 1) % 12]!);
      const reorder = shuffle ? [layers(board, wanted)] : [];
      const rest = [...removed.map(id => remove(board, id)), ...fresh.map(id => create(object(id)))];
      const commands = first ? [...reorder, ...rest] : [...rest, ...reorder];
      if (!commands.length) continue;
      board = save(board, commands);
      seen.push(board.order);
    }
    const revisions = seen.map((_, i) => i + 1).slice(1);
    for (const revision of [...revisions].reverse()) {
      board = undo(board, revision);
      expect(board.order).toEqual(seen[revision - 2]);
    }
    const undone = revisions.map((_, i) => board.revision - i);
    undone.forEach((revision, i) => {
      board = undo(board, revision);
      expect(board.order).toEqual(seen[i + 1]);
    });
  }), { numRuns: 60 });
});

it('refuses an order that names an object twice, even when a later command removes it', () => {
  const board = stack('a', 'b', 'c');
  expect(() => save(board, [layers(board, ['c', 'a', 'b', 'a']), remove(board, 'a')]))
    .toThrow(expect.objectContaining({ status: 400, message: 'Object stacking order does not match the board.' }));
});

it('keeps an old change whose whole list names an object twice, so the board still opens after a save', () => {
  const board = save(stack('a', 'b', 'c'), [layers(stack('a', 'b', 'c'), ['c', 'a', 'b'])]), saved = JSON.parse(serializeBoard(save(board, [remove(board, 'a')])));
  const whole = (before: string[], after: string[]) => ({ target: 'order', before: { exists: true, value: before }, after: { exists: true, value: after }, beforeVersion: 1 });
  saved.history[1].effects = [whole(['a', 'b', 'c'], ['c', 'a', 'b', 'a'])];
  saved.history[2].effects[1] = whole(['c', 'a', 'b', 'a'], ['c', 'b']);
  const opened = parseBoard(JSON.stringify(saved));
  expect(opened.history[2]?.effects[1]).toEqual(whole(['c', 'a', 'b', 'a'], ['c', 'b']));
  expect(parseBoard(serializeBoard(opened))).toEqual(opened);
});

it('saves a board as version 2 once its history holds a short order change, and as version 1 until then', () => {
  const version = (board: Board) => JSON.parse(serializeBoard(board)).version;
  const titled = save(room(), [{ type: 'set-title', title: 'Plan', expected: 0 }]);
  expect(version(room())).toBe(1);
  expect(version(titled)).toBe(1);
  expect(version(parseBoard(serializeBoard(titled)))).toBe(1);
  const created = save(titled, [create(object('a'))]);
  expect(version(created)).toBe(2);
  expect(version(undo(created))).toBe(2);
  expect(version(save(created, [{ type: 'set-title', title: 'Later', expected: 1 }]))).toBe(2);
});

it('opens both versions, and writes the one the history calls for', () => {
  expect(older.board.version).toBe(1);
  const opened = parseBoard(JSON.stringify(older.board));
  expect(opened.version).toBe(2);
  expect(parseBoard(serializeBoard(opened))).toEqual(opened);
  // Saved by a build of this branch from before version 2.
  expect(parseBoard(JSON.stringify({ ...opened, version: 1 }))).toEqual(opened);
});

it('stays small as the board grows', () => {
  const size = (n: number) => JSON.stringify(stack(...Array.from({ length: n }, (_, i) => `note-${1000 + i}`)).history).length;
  expect(size(400) / size(100)).toBeLessThan(4.1);
});
