import { expect, it } from 'vitest';
import { applyRequest, parseBoard, type Board, type ChangeRequest, type Command } from '../src/domain/board';
import { create, diagram, later, room, save, time } from './board-fixtures';
import { object } from './helpers';

const undo = (board: Board, revert = board.revision, actor = 'host') =>
  applyRequest(board, { id: `undo-${board.revision}`, commands: [], revert, expectedRevision: board.revision }, actor, later);
const unavailable = expect.objectContaining({ status: 409, message: 'The board changed since this action. Undo is unavailable.' });
const title: Command = { type: 'set-title', title: 'Renamed', expected: 0 };

it('requires a whole revision in this history, the current board revision, and no other commands', () => {
  expect(() => undo(room(), 0)).toThrow(unavailable);
  const board = save(room(), [title]);
  const request: ChangeRequest = { id: 'bad', commands: [], expectedRevision: 1, revert: 1 };
  for (const invalid of [{ revert: 0 }, { revert: 2 }, { revert: 0.5 }, { expectedRevision: 0 }, { commands: [create(object('x'))] }]) {
    expect(() => applyRequest(board, { ...request, ...invalid }, 'host')).toThrow(unavailable);
  }
});

it('refuses a whole batch if it also changes participant or discussion state', () => {
  const board = save(room(), [title, { type: 'rename', participantId: 'host', name: 'Alex' }]);
  expect(() => undo(board)).toThrow(expect.objectContaining({ status: 409, message: 'This action cannot be undone.' }));
});

it('requires every intervening change to have been reversed in order by the same participant', () => {
  const first = save(room(), [title]), second = save(first, [create(object('a'))]);
  expect(() => undo(second, 1)).toThrow(unavailable);
  expect(() => undo(save(second, [create(object('b'))]), 1)).toThrow(unavailable);
  expect(() => undo(save(first, [create(object('guest-note'))], 'guest'), 1)).toThrow(unavailable);
  const guestEdit = save(first, [create(object('other'))], 'guest');
  expect(() => undo(undo(guestEdit, 2, 'guest'), 1)).toThrow(unavailable);
  const back = undo(undo(second), 1);
  expect(back.title).toBe('Room');
  expect(back.history.at(-1)).toMatchObject({ reverts: 1, effects: [
    { target: 'title', before: { exists: true, value: 'Renamed' }, after: { exists: true, value: 'Room' }, beforeVersion: 1 },
  ] });
});

it('skips a conflict-only entry, but blocks undo across an agent write even when it also reports a conflict', () => {
  const board = save(room(), [title]);
  const change = (commands: Command[]) => applyRequest(board, { id: 'agent', commands }, 'bot', later, {
    basedOn: 0, agentReceipt: { fingerprint: 'old', result: {} },
    conflicts: [{ id: 'room', field: 'title', basedOn: 0, changedAt: 1, reason: 'changed', current: 'Renamed', proposed: 'Alternative' }],
  });
  expect(undo(change([]), 1).title).toBe('Room');
  expect(() => undo(change([create(object('x'))]), 1)).toThrow(unavailable);
});

it('reverses creation and stacking in reverse order using the current revision of each object', () => {
  const created = save(room(), [create(object('one')), create(object('two'))]);
  const back = undo(created);
  expect(back.objects).toEqual([]);
  expect(back.order).toEqual([]);
  expect(back.history.at(-1)?.effects).toMatchObject([
    { target: 'order-change', beforeVersion: 1, before: { exists: true, value: [[1, 'two']] }, after: { value: [] } },
    { target: 'object', objectId: 'two', beforeVersion: 1, before: { exists: true }, after: { exists: false } },
    { target: 'order-change', beforeVersion: 2, before: { exists: true, value: [[0, 'one']] }, after: { value: [] } },
    { target: 'object', objectId: 'one', beforeVersion: 1, before: { exists: true }, after: { exists: false } },
  ]);
  const again = undo(back);
  expect(again.history.at(-1)?.effects[0]).toMatchObject({
    target: 'object', beforeVersion: 2, before: { exists: false }, after: { exists: true, value: { id: 'one', revision: 3 } },
  });
});

it('restores a deleted connector with a fresh clock for every field and journals its removal again', () => {
  const board = diagram();
  const removed = save(board, [{ type: 'disconnect', connectionId: 'bc', expected: 1, incarnation: 1 }]);
  const restored = undo(removed);
  const connection = {
    ...board.connections[1], revision: 3, versions: { ends: 3, style: 3, label: 3 },
    provenance: { createdBy: 'host', updatedBy: 'host', createdAt: time, updatedAt: later },
  };
  expect(restored.connections).toEqual([board.connections[0], connection]);
  expect(restored.tombstones).toEqual({});
  expect(restored.history.at(-1)?.effects).toMatchObject([{
    target: 'connection', connectionId: 'bc', beforeVersion: 2, before: { exists: false }, after: { exists: true, value: connection },
  }]);
  const again = undo(restored);
  expect(again.connections).toEqual([board.connections[0]]);
  expect(again.tombstones).toEqual({ bc: 4 });
  expect(again.history.at(-1)?.effects).toMatchObject([{
    target: 'connection', connectionId: 'bc', beforeVersion: 3, before: { exists: true, value: connection }, after: { exists: false },
  }]);
});

it('reverses fields on just the edited object and connector, removing the agent text review flag', () => {
  const board = diagram();
  const edited = save(board, [
    { type: 'set', objectId: 'b', incarnation: 1, field: 'text', expected: 1, value: 'Bot text' },
    { type: 'set', objectId: 'b', incarnation: 1, field: 'geometry', expected: 1, value: { x: 42 } },
    { type: 'set', objectId: 'b', incarnation: 1, field: 'parent', expected: 1, value: 'a' },
    { type: 'set-connection', connectionId: 'bc', incarnation: 1, field: 'label', expected: 1, value: 'New' },
  ], 'bot');
  expect(edited.history.at(-1)?.effects[0]).toHaveProperty('reviewText', true);
  const back = undo(edited, 2, 'bot');
  expect(back.objects[0]).toEqual(board.objects[0]);
  expect(back.objects[1]).toMatchObject({ parent: null, geometry: { x: 100 }, content: { text: 'Original · 日本語' },
    revision: 3, versions: { text: 3, geometry: 3, parent: 3, style: 1 }, provenance: { updatedBy: 'bot', updatedAt: later } });
  expect(back.connections[0]).toEqual(board.connections[0]);
  expect(back.connections[1]).toMatchObject({ label: 'bc', revision: 3, versions: { label: 3, ends: 1, style: 1 },
    provenance: { updatedBy: 'bot', updatedAt: later } });
  const effects = back.history.at(-1)?.effects;
  expect(effects).toMatchObject([
    { target: 'connection-field', before: { exists: true, value: 'New' }, beforeVersion: 2, after: { value: 'bc' } },
    { target: 'field', field: 'parent', before: { exists: true, value: 'a' } },
    { target: 'field', field: 'geometry', before: { exists: true, value: { x: 42 } } },
    { target: 'field', field: 'text', before: { exists: true, value: 'Bot text' }, beforeVersion: 2 },
  ]);
  expect(effects?.[3]).not.toHaveProperty('reviewText');
});

it.each([
  ['field', { objectId: 'missing', field: 'text' }, 'The object is no longer available.'],
  ['connection-field', { connectionId: 'missing', field: 'label' }, 'The connector is no longer available.'],
] as const)('explains an unavailable %s target in older history', (target, key, message) => {
  const board = save(room(), [title]);
  const history = board.history.map(entry => ({ ...entry, effects: [{
    ...key, target, incarnation: 1, before: { exists: true, value: 'Old' }, after: { exists: true, value: 'New' }, beforeVersion: 0,
  }] }));
  const reopened = parseBoard(JSON.stringify({ ...board, history }));
  expect(() => undo(reopened)).toThrow(expect.objectContaining({ status: 409, message }));
});
