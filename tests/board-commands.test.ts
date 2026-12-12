import { expect, it } from 'vitest';
import { applyRequest, type Board, type ChangeRequest, type Command, type Field } from '../src/domain/board';
import { create, diagram, link, room, save } from './board-fixtures';
import { object } from './helpers';

function rejected(board: Board, commands: readonly unknown[], message: string, status = 400, id?: string) {
  expect(() => save(board, commands as Command[])).toThrow(expect.objectContaining({ message, status, id }));
}

const set = (field: Field, value: unknown, objectId = 'b'): Extract<Command, { type: 'set' }> =>
  ({ type: 'set', field, value, objectId, expected: 1, incarnation: 1 });
const remove = { type: 'delete', objectId: 'b', incarnation: 1, expected: 1 } as const;
const label = { type: 'set-connection', connectionId: 'ab', field: 'label', value: 'New', incarnation: 1, expected: 1 } as const;
const disconnect = { type: 'disconnect', connectionId: 'ab', expected: 1, incarnation: 1 } as const;
const title = { type: 'set-title', title: 'Updated', expected: 0 } as const;
const rename = { type: 'rename', participantId: 'host', name: 'Alex' } as const;
const icon = { type: 'icon', participantId: 'host', icon: 'stamps/star' } as const;
const order: Command = { type: 'order', order: ['c', 'a', 'b'], expected: 1 };

it('requires an attributed, well-formed, nonempty request of at most 500 commands', () => {
  const board = diagram();
  const invalid = 'Invalid board change request.';
  for (const request of [null, { id: 'bad id', commands: [title] }, { id: 'r', commands: null }, { id: 'r', commands: [] }]) {
    expect(() => applyRequest(board, request as ChangeRequest, 'host')).toThrow(invalid);
  }
  expect(() => save(board, [title], 'absent')).toThrow(invalid);
  const batch: Command[] = Array.from({ length: 500 }, (_, index) => ({
    type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: `m${index}`, text: 'Message', mentions: [] } },
  }));
  expect(save(board, batch).discussions[0]?.messages).toHaveLength(500);
  expect(() => save(board, [...batch, title])).toThrow(invalid);
  rejected(board, [null], 'Unsupported board operation.');
  rejected(board, [{ type: 'teleport', objectId: 12 }], 'Unsupported board operation.');
});

it('ties receipts to their original actor and ignores task IDs on human and malformed agent requests', () => {
  const request = { id: 'original', taskId: 'task', commands: [title] };
  const board = applyRequest(room(), request, 'host');
  expect(board.history[0]).not.toHaveProperty('taskId');
  expect(applyRequest(board, request, 'host')).toBe(board);
  expect(() => applyRequest(board, request, 'guest')).toThrow(expect.objectContaining({
    message: 'This save belongs to a different participant.', status: 409,
  }));
  expect(applyRequest(room(), { ...request, taskId: 'not valid' }, 'bot').history[0]).not.toHaveProperty('taskId');
  expect(applyRequest(room(), request, 'bot').history[0]?.taskId).toBe('task');
});

it('requires a trimmed single-line board title up to 120 characters and the last title revision', () => {
  const base = diagram();
  for (const bad of [null, '', ' x', 'x ', 'a\nb', 'x'.repeat(121)]) {
    rejected(base, [{ ...title, title: bad }], 'Enter a board name of up to 120 characters without line breaks.');
  }
  rejected(base, [{ ...title, title: '    ' }], 'Enter a board name of up to 120 characters without line breaks.');
  const titled = save(base, [{ ...title, title: 'x'.repeat(120) }]);
  expect(titled.title).toBe('x'.repeat(120));
  rejected(titled, [title], 'The board name changed. Reload before renaming it.', 409);
  rejected(base, [title, title], 'A change names the board more than once.');
});

it('checks ownership and duplicate profile edits, and only skips taken icons when requested', () => {
  const base = room();
  rejected(base, [{ ...rename, participantId: 'guest' }], 'You can only change your own name.', 403);
  rejected(base, [{ ...icon, participantId: 'guest' }], 'You can only change your own icon.', 403);
  rejected(base, [rename, rename], 'A change renames you more than once.');
  rejected(base, [icon, icon], 'A change sets your icon more than once.');
  rejected(base, [{ ...rename, name: 'Ana' }], 'Someone on this board already has that name.');
  const taken = { ...icon, icon: 'faces/wink' };
  rejected(base, [taken], 'Someone on this board already has that icon.');
  rejected(base, [{ ...icon, icon: 'invalid', ifFree: true }], 'Choose one of the board icons.');
  const changed = save(base, [rename, icon]);
  expect(changed.participants['host']).toEqual({ id: 'host', kind: 'human', name: 'Alex', icon: 'stamps/star' });
  expect(changed.history[0]?.effects).toEqual([
    { target: 'participant', participantId: 'host', before: { exists: true, value: 'Host' }, after: { exists: true, value: 'Alex' }, beforeVersion: 0 },
    { target: 'participant', participantId: 'host', field: 'icon', before: { exists: false }, after: { exists: true, value: 'stamps/star' }, beforeVersion: 0 },
  ]);
  const kept = save(changed, [{ ...taken, ifFree: true }]);
  expect(kept.history[1]?.effects).toEqual([]);
  expect(kept.participants).toEqual(changed.participants);
  expect(save(kept, [{ ...icon, icon: 'faces/shy' }]).history[2]?.effects[0]?.before).toEqual({ exists: true, value: 'stamps/star' });
});

it('reports the nested identity that failed and reserves IDs across object and connector creation', () => {
  const board = diagram(), badItem = 'Invalid or reused object identity.', badLink = 'Invalid or reused connector identity.';
  for (const item of [null, { id: 1 }, { ...object('bad'), content: null }, { ...object('bad'), content: { text: Array(200_001) } }]) {
    rejected(board, [{ type: 'create', object: item }], badItem, 400, typeof item?.id === 'string' ? 'bad' : undefined);
  }
  rejected(board, [create(object('ab'))], badItem, 400, 'ab');
  rejected(board, [{ type: 'connect', connection: link('bad', 'a', 'a') }], badLink, 400, 'bad');
  rejected(board, [{ type: 'connect', connection: link('a') }], badLink, 400, 'a');
  const add = { type: 'connect', connection: link('new') };
  rejected(board, [add, add], badLink, 400, 'new');
  rejected(board, [add, create(object('new'))], badItem, 400, 'new');
  rejected(board, [create(object('new')), add], badLink, 400, 'new');
  rejected(board, [{ type: 'discuss', discussion: { id: 'bad id', objectId: 'a', message: { id: 'm', text: 'Hi', mentions: [] } } }],
    'Invalid or reused discussion identity.', 400, 'bad id');
});

it('rejects stale or malformed ordering, and records the previous layer order on a valid change', () => {
  const board = diagram();
  for (const patch of [{ order: null }, { order: ['a', 'b c'] }, { expected: 0 }]) {
    rejected(board, [{ ...order, ...patch }], 'The object order changed. Reload before changing layers.', 409);
  }
  rejected(board, [order, order], 'A change contains duplicate layer operations.');
  const next = save(board, [order]);
  expect(next.order).toEqual(['c', 'a', 'b']);
  expect(next.history[1]?.effects).toEqual([{ target: 'order', before: { exists: true, value: ['a', 'b', 'c'] },
    after: { exists: true, value: ['c', 'a', 'b'] }, beforeVersion: 1 }]);
});

it('rejects missing targets, stale incarnations and stale versions separately', () => {
  const board = diagram();
  for (const patch of [{ objectId: 'absent' }, { objectId: 'b', incarnation: 0 }]) {
    rejected(board, [{ ...remove, ...patch }], 'This object changed or was removed. Reload to get the current board.', 409, patch.objectId);
  }
  for (const patch of [{ connectionId: 'absent' }, { connectionId: 'ab', incarnation: 0 }]) {
    rejected(board, [{ ...label, ...patch }], 'This connector changed or was removed. Reload to get the current board.', 409, patch.connectionId);
  }
  rejected(board, [{ ...remove, expected: 0 }], 'This object has newer changes. Reload before deleting it.', 409, 'b');
  rejected(board, [{ ...disconnect, expected: 0 }], 'This connector has newer changes. Reload before removing it.', 409, 'ab');
  const stale = 'This field has newer changes. Reload to keep them.';
  for (const patch of [{ expected: 0 }, { field: 'other' }]) {
    rejected(board, [{ ...set('text', 'x'), ...patch }], stale, 409, 'b');
    rejected(board, [{ ...label, ...patch }], stale, 409, 'ab');
  }
});

it('rejects duplicate writes and edits after deletion within a single atomic change', () => {
  const board = diagram(), edit = set('text', 'Updated');
  for (const command of [edit, remove]) rejected(board, [command, command], 'A change contains duplicate object fields.', 400, 'b');
  for (const command of [label, disconnect]) rejected(board, [command, command], 'A change contains duplicate connector fields.', 400, 'ab');
  rejected(board, [disconnect, label], 'A connector is edited after removal in the same change.', 400, 'ab');
  rejected(board, [remove, edit], 'An object is edited after removal in the same change.', 400, 'b');
  expect(board.revision).toBe(1);
  expect(board.connections).toHaveLength(2);
  const removed = save(board, [disconnect, { ...disconnect, connectionId: 'bc' }, remove]);
  expect(removed.history[1]?.effects[2]).toMatchObject({ target: 'object', objectId: 'b',
    before: { exists: true, value: board.objects[1] }, after: { exists: false } });
});

it('restricts typed fields to the right objects and chooses a specific error for each invalid edit', () => {
  const board = diagram();
  const invalid = (field: Field, value: unknown, message: string, id = 'b') => rejected(board, [set(field, value, id)], message, 400, id);
  invalid('name', 'Bad\nname', 'Names have up to 120 characters and no line breaks.');
  invalid('text', 5, 'Invalid object text.');
  invalid('crop', null, 'Invalid image crop.');
  invalid('shape', 'circle', 'Invalid shape outline.');
  invalid('shape', 'not-a-shape', 'Invalid shape outline.', 'c');
  invalid('parent', 'bad id', 'Objects can only be placed in an existing group or section.');
  for (const patch of [null, { x: 12, z: 32 }, { width: 50 }]) invalid('geometry', patch, 'Invalid object geometry.');
  expect(save(board, [set('geometry', { x: 42 })]).objects[1]?.geometry.x).toBe(42);
  const doc = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';
  invalid('assetId', 'a'.repeat(64), doc);
  invalid('images', {}, doc);
  const edited = save(board, [set('shape', 'diamond', 'c'), set('name', 'Named'), set('parent', null)]);
  expect(edited.objects[1]).toMatchObject({ name: 'Named', parent: null });
  expect(edited.objects[2]?.content.shape).toBe('diamond');
});

it('changes document sources and maps only with a supported asset ID and an object map', () => {
  const file = { id: 'a'.repeat(64), name: 'source.md', mediaType: 'text/markdown', size: 0 };
  const other = { ...file, id: 'b'.repeat(64) };
  const base = save(room(), [{ type: 'asset', asset: file }, { type: 'asset', asset: other },
    create({ ...object('b', 'document'), content: { text: '', assetId: file.id, images: {} } })]);
  const reason = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';
  for (const command of [set('assetId', [file.id]), set('assetId', 'broken'), set('images', [])]) rejected(base, [command], reason, 400, 'b');
  const next = save(base, [set('assetId', other.id), set('images', {})]);
  expect(next.objects[0]?.content).toMatchObject({ assetId: other.id, images: {} });
});

it('keeps typed board failures distinct from a failure to clone nonportable extension data', () => {
  const invalid = { ...object('item'), extension: () => 'local only' };
  expect(() => save(room(), [create(invalid)])).toThrow(expect.objectContaining({ name: 'DataCloneError' }));
  expect(() => save(room(), [create(invalid)])).toThrow(expect.not.objectContaining({ id: 'item' }));
});

it('keeps a discussion ID separate from a removal on the same board', () => {
  const initial = save(room(), [create(object('b')), create(object('a')), {
    type: 'discuss', discussion: { id: 'b:delete', objectId: 'a', message: { id: 'm', text: 'Hi', mentions: [] } },
  }]);
  const changed = save(initial, [remove, { type: 'archive', discussionId: 'b:delete', archived: true }]);
  expect(changed.objects.map(o => o.id)).toEqual(['a']);
  expect(changed.discussions[0]?.archived?.by).toBe('host');
});

it('keeps extension clocks while replacing supplied ownership, and journals exact before and after values', () => {
  const item = { ...object('b'), versions: { text: 88, custom: 2 }, provenance: { createdBy: 'other', source: 'import' } };
  const base = save(room(), [create(object('a')), create(item), { type: 'connect', connection: link() }, title]);
  expect(base.objects[1]?.versions).toMatchObject({ text: 1, custom: 2 });
  expect(base.objects[1]?.provenance).toMatchObject({ createdBy: 'host', source: 'import' });
  expect(base.history[0]?.effects.slice(-2)).toMatchObject([
    { target: 'connection', before: { exists: false }, after: { exists: true, value: base.connections[0] } },
    { target: 'title', before: { exists: true, value: 'Room' }, after: { exists: true, value: 'Updated' } },
  ]);
  const next = save(base, [set('text', 'Edited'), label]);
  expect(next.history[1]?.effects).toEqual([
    { target: 'field', objectId: 'b', field: 'text', incarnation: 1, beforeVersion: 1,
      before: { exists: true, value: 'Original · 日本語' }, after: { exists: true, value: 'Edited' } },
    { target: 'connection-field', connectionId: 'ab', field: 'label', incarnation: 1, beforeVersion: 1,
      before: { exists: true, value: 'ab' }, after: { exists: true, value: 'New' } },
  ]);
});

it('requires a real conflict for an otherwise empty agent write', () => {
  const change = { basedOn: 0, agentReceipt: { fingerprint: 'empty', result: {} } };
  expect(() => applyRequest(room(), { id: 'empty', commands: [] }, 'bot', undefined, change)).toThrow('Invalid board change request.');
});
