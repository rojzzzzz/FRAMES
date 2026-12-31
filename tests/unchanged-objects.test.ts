import { expect, it } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, diff, overlay, type Board, type Command } from '../src/domain/board';
import { create, diagram, save } from './board-fixtures';
import { must, object } from './helpers';

/** The board as the next poll or save answer brings it: every value parsed anew. */
const parsed = (board: Board) => clone(board);
const find = (board: Board, id: string) => must(board.objects.find(o => o.id === id), id);
const set = (board: Board, objectId: string, value: string): Command =>
  ({ type: 'set', objectId, field: 'text', value, expected: find(board, objectId).versions.text, incarnation: find(board, objectId).incarnation });

it('lays a draft over a board without copying the objects and connectors it leaves alone', () => {
  const base = diagram();
  const local = overlay(base, [set(base, 'b', 'Edited')]);
  expect(find(local, 'a')).toBe(find(base, 'a'));
  expect(find(local, 'b').content.text).toBe('Edited');
  expect(find(base, 'b').content.text).toBe('Original · 日本語');
  expect(local.connections[0]).toBe(base.connections[0]);
  overlay(base, [create(object('new')), { type: 'delete', objectId: 'c', expected: 1, incarnation: 1 }]);
  expect(base.objects.map(o => o.id)).toEqual(['a', 'b', 'c']);
  expect(base.connections.map(c => c.id)).toEqual(['ab', 'bc']);
  expect(base.order).toEqual(['a', 'b', 'c']);
});

it('keeps every object and connector a received board did not change, from the first poll on', () => {
  const first = diagram(), editor = new Editor(first);
  const before = editor.getSnapshot().board, next = save(first, [set(first, 'b', 'From someone else')]);
  editor.receive(parsed(next));
  const after = editor.getSnapshot().board;
  expect(find(after, 'a')).toBe(find(before, 'a'));
  expect(find(after, 'c')).toBe(find(before, 'c'));
  expect(after.connections[0]).toBe(before.connections[0]);
  expect(find(after, 'b').content.text).toBe('From someone else');
  expect(after).toEqual(next);
  editor.dispose();
});

it('shows a received object whose content differs even when its revision is the one already here', () => {
  // A board file put back from a copy can reuse a revision number for something else.
  const first = diagram(), editor = new Editor(first), restored = save(first, [set(first, 'b', 'Later')]);
  find(restored, 'a').content.text = 'From the copy';
  editor.receive(parsed(restored));
  expect(find(editor.getSnapshot().board, 'a').content.text).toBe('From the copy');
  editor.dispose();
});

it('keeps the other objects while an edit is saved, and the draft while a board arrives', async () => {
  let authority = diagram();
  const editor = new Editor(authority, request => { authority = applyRequest(authority, request, 'host'); return Promise.resolve(parsed(authority)); });
  try {
    const before = editor.getSnapshot().board;
    editor.update('b', 'text', 'Mine');
    await editor.save();
    const saved = editor.getSnapshot().board;
    expect(find(saved, 'a')).toBe(find(before, 'a'));
    expect(saved).toEqual(authority);

    editor.update('c', 'text', 'Draft');
    authority = save(authority, [set(authority, 'b', 'Theirs')]);
    editor.receive(parsed(authority));
    const mixed = editor.getSnapshot().board;
    expect(find(mixed, 'a')).toBe(find(before, 'a'));
    expect([find(mixed, 'b').content.text, find(mixed, 'c').content.text]).toEqual(['Theirs', 'Draft']);
    expect(diff(authority, mixed)).toMatchObject([{ type: 'set', objectId: 'c', field: 'text', value: 'Draft' }]);
    await editor.save();
    expect(editor.getSnapshot().board).toEqual(authority);
  } finally { editor.dispose(); }
});
