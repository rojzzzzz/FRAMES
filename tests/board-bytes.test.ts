import fc from 'fast-check';
import { expect, it } from 'vitest';
import { applyRequest, diff, freezeBoard, serializeBoard, type Board, type BoardObject } from '../src/domain/board';
import { BoardBytes } from '../src/server/board-bytes';
import { actor, applyEdits, edits, hitsKnownGap, RUNS, savedBoard } from './board-properties';
import { create, diagram, save } from './board-fixtures';
import { object } from './helpers';

const text = (bytes: BoardBytes, board: Board) => Buffer.concat(bytes.of(board)).toString('utf8');

it('writes exactly what serializeBoard writes, save after save', () => {
  fc.assert(fc.property(fc.array(edits, { minLength: 1, maxLength: 6 }), rounds => {
    const bytes = new BoardBytes();
    let board = freezeBoard(savedBoard());
    expect(text(bytes, board)).toBe(serializeBoard(board));
    rounds.forEach((list, i) => {
      const local = applyEdits(board, list, `r${i}-`), commands = diff(board, local);
      if (!commands.length || hitsKnownGap(board, local)) return;
      board = freezeBoard(applyRequest(board, { id: `round-${i}`, commands }, actor.id));
      expect(text(bytes, board)).toBe(serializeBoard(board));
    });
  }), { numRuns: RUNS });
});

it('turns an object into text once while it stays the same, and again once it changes', () => {
  const counted = new Map<string, number>();
  /** The object as saved, counting each time it is turned into text. */
  const counting = (item: BoardObject) => Object.defineProperty({ ...item }, 'toJSON', {
    enumerable: false, value(this: BoardObject) { counted.set(item.id, (counted.get(item.id) ?? 0) + 1); return { ...this }; },
  }) as BoardObject;
  const bytes = new BoardBytes();
  const start = save(diagram(), [create(object('d'))]);
  const first = freezeBoard({ ...start, objects: start.objects.map(counting) });
  expect(text(bytes, first)).toBe(serializeBoard(first));
  const moved = freezeBoard({ ...first, revision: first.revision + 1, objects: first.objects.map(o => o.id === 'b' ? counting({ ...o, geometry: { ...o.geometry, x: 5 } }) : o) });
  counted.clear();
  expect(text(bytes, moved)).toContain('"x": 5');
  expect(Object.fromEntries(counted)).toEqual({ b: 1 });
});

it('turns an object into text every time while it can still change', () => {
  const bytes = new BoardBytes();
  const board = save(diagram(), [create(object('d'))]);
  expect(text(bytes, board)).toBe(serializeBoard(board));
  (board.objects[0]!.geometry as { x: number }).x = 77;
  expect(text(bytes, board)).toBe(serializeBoard(board));
});
