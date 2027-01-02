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
    let board = freezeBoard(applyRequest(savedBoard(), { id: 'folders', commands: [{ type: 'create-folder', folder: { id: 'f1', name: 'Ideas' } }, { type: 'create-folder', folder: { id: 'f2', name: 'Later' } }] }, actor.id));
    expect(text(bytes, board)).toBe(serializeBoard(board));
    rounds.forEach((list, i) => {
      const local = applyEdits(board, list, `r${i}-`), commands = diff(board, local);
      if (!commands.length || hitsKnownGap(board, local)) return;
      board = freezeBoard(applyRequest(board, { id: `round-${i}`, commands }, actor.id));
      expect(text(bytes, board)).toBe(serializeBoard(board));
      // Undo builds every record anew, so none of the text kept for the old ones applies.
      if (i % 2) {
        let undone: Board | undefined;
        try { undone = applyRequest(board, { id: `undo-${i}`, commands: [], revert: board.revision, expectedRevision: board.revision }, actor.id); }
        catch { /* Some changes cannot be undone. */ }
        if (undone) { board = freezeBoard(undone); expect(text(bytes, board)).toBe(serializeBoard(board)); }
      }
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
  const written = text(bytes, moved);
  expect(Object.fromEntries(counted)).toEqual({ b: 1 });
  expect(written).toContain('"x": 5');
  expect(written).toBe(serializeBoard(moved));
});

it('turns an object into text every time while it can still change', () => {
  const bytes = new BoardBytes();
  const board = save(diagram(), [create(object('d'))]);
  expect(text(bytes, board)).toBe(serializeBoard(board));
  (board.objects[0]!.geometry as { x: number }).x = 77;
  expect(text(bytes, board)).toBe(serializeBoard(board));
});

it('writes a hole in a list as null, as JSON does', () => {
  const board = save(diagram(), [create(object('d'))]);
  const holey = { ...board, extensions: {}, folders: [, board.objects[0]] as unknown as Board['folders'] };
  expect(text(new BoardBytes(), holey)).toBe(serializeBoard(holey));
});
