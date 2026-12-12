import { expect, it } from 'vitest';
import { parseBoard, serializeBoard } from '../src/domain/board';
import { create, diagram, link, room, save } from './board-fixtures';
import { must, object } from './helpers';

const read = (value: unknown) => parseBoard(JSON.stringify(value));

it('opens the original format without discussions and writes readable JSON with a final newline', () => {
  const base = room();
  const { discussions: _, ...original } = base;
  expect(read(original)).toEqual(base);
  expect(serializeBoard(base)).toMatch(/^\{\n  "format": "frames-board",/);
  expect(serializeBoard(base).endsWith('}\n')).toBe(true);
});

it('rejects unsupported formats separately from damaged board structures', () => {
  const base = room();
  for (const file of [null, { ...base, format: 'frames' }, { ...base, version: 2 }]) {
    expect(() => read(file)).toThrow('Unsupported board format or version. Use a compatible FRAMES version.');
  }
  for (const patch of [
    { id: 'bad id' }, { title: null }, { revision: -1 }, { revision: 1.1 }, { orderRevision: -1 }, { orderRevision: 1 },
    { createdAt: '2026-01-01' }, { createdAt: { toString: 'date' } }, { updatedAt: 'not a date' }, { ownerId: '' },
    { participants: null }, { assets: [] }, { extensions: [] }, { tombstones: null },
    { objects: {} }, { connections: {} }, { order: {} }, { history: {} }, { discussions: {} },
  ]) expect(() => read({ ...base, ...patch })).toThrow('The saved board has an invalid document structure.');
});

it('requires the owner, stable participant IDs, nonempty names, known roles and string icons', () => {
  const base = room(), host = must(base.participants['host'], 'host');
  expect(() => read({ ...base, ownerId: 'absent' })).toThrow('The board owner is missing.');
  for (const [key, actor] of [
    ['bad id', { ...host, id: 'bad id' }], ['guest', null], ['different', host], ['host', { ...host, name: 1 }],
    ['host', { ...host, name: '' }], ['host', { ...host, kind: 'observer' }], ['host', { ...host, icon: null }],
  ] as const) {
    expect(() => read({ ...base, participants: { ...base.participants, [key]: actor } })).toThrow('Invalid participant attribution.');
  }
});

it('checks identity, creation and edit attribution, and all object revision clocks', () => {
  const base = diagram(), first = must(base.objects[0], 'section');
  const reject = (value: unknown) => expect(() => read({ ...base, objects: [value, ...base.objects.slice(1)] })).toThrow('Invalid or duplicate board object.');
  reject(null);
  reject({ ...first, id: 'b' });
  for (const patch of [{ revision: 2 }, { revision: -1 }, { versions: null }, { incarnation: -1 }, { incarnation: 2 }, { provenance: null }]) {
    reject({ ...first, ...patch });
  }
  for (const field of ['name', 'text', 'parent', 'geometry', 'style']) {
    for (const value of [-1, 2]) reject({ ...first, versions: { ...first.versions, [field]: value } });
  }
  for (const field of ['text', 'style', 'geometry']) reject({ ...first, versions: { ...first.versions, [field]: undefined } });
  for (const patch of [
    { createdBy: 'absent' }, { createdBy: ['host'] }, { updatedBy: 'absent' }, { updatedBy: ['host'] },
    { createdAt: 'bad' }, { updatedAt: 'bad' },
  ]) reject({ ...first, provenance: { ...first.provenance, ...patch } });
  const legacy = { ...first, versions: { text: 0, geometry: 1, style: 1 } };
  expect(read({ ...base, objects: [legacy, ...base.objects.slice(1)] }).objects[0]).toEqual(legacy);
});

it('checks connector clocks, disjoint identities and both ends of a link', () => {
  const board = diagram(), first = must(board.connections[0], 'ab');
  for (const connection of [
    null, { ...first, id: 'a' }, { ...first, id: 'bc' }, { ...first, label: null }, { ...first, revision: 2 },
    ...['ends', 'label', 'style'].map(field => ({ ...first, versions: { ...first.versions, [field]: undefined } })),
  ]) expect(() => read({ ...board, connections: [connection, board.connections[1]] })).toThrow('Invalid or duplicate connector.');
  for (const bad of [link('bad', 'missing', 'b'), link('bad', 'a', 'absent')]) {
    expect(() => read({ ...board, connections: [...board.connections, { ...first, ...bad }] })).toThrow('A connector must join two objects on this board.');
    expect(() => save(board, [{ type: 'connect', connection: bad }])).toThrow(expect.objectContaining({
      id: 'bad', status: 400, message: 'Connectors must join two objects on this board. Remove a connector before removing its object.',
    }));
  }
});

it('detects non-containers, missing ancestors and cycles when opening a saved board or saving a change', () => {
  const board = save(room(), [
    create(object('outer', 'section')), create({ ...object('inner', 'group'), parent: 'outer' }), create(object('note')),
  ]);
  for (const parent of ['absent', 'note', 'inner', 'outer']) {
    const changed = [{ ...board.objects[0], parent }, ...board.objects.slice(1)];
    expect(() => read({ ...board, objects: changed })).toThrow('Objects can only be placed in an existing group or section.');
    expect(() => save(board, [{ type: 'set', objectId: 'outer', field: 'parent', incarnation: 1, expected: 1, value: parent }]))
      .toThrow(expect.objectContaining({ id: parent === 'inner' ? 'outer' : parent, status: 400,
        message: 'Objects can only be placed in an existing group or section.' }));
  }
  // The first item leads into a cycle that never visits the item itself.
  const [outer, inner, note] = board.objects;
  expect(() => read({ ...board, objects: [{ ...note, parent: 'inner' }, { ...outer, parent: 'inner' }, inner] }))
    .toThrow('Objects can only be placed in an existing group or section.');
});

it('checks that the layer order is a permutation and removed IDs are free with valid revisions', () => {
  const board = diagram();
  for (const order of [['a', 'b'], ['a', 'a', 'b'], ['a', 'b', 'c', 'c'], ['a', 'b', 'ab']]) {
    expect(() => read({ ...board, order })).toThrow('Object stacking order does not match the board.');
  }
  for (const tombstones of [{ 'bad id': 1 }, { old: -1 }, { old: 2 }, { ab: 1 }, { a: 1 }]) {
    expect(() => read({ ...board, tombstones })).toThrow('Invalid removed-object identity.');
  }
  expect(read({ ...board, tombstones: { old: 1 } }).tombstones).toEqual({ old: 1 });
});

it('requires contiguous attributed history, unique receipts, and a matching board revision', () => {
  const board = save(diagram(), [{ type: 'set-title', title: 'Edited', expected: 0 }]);
  const first = must(board.history[0], 'initial save'), last = must(board.history[1], 'rename');
  for (const entry of [
    null, { ...last, id: '' }, { ...last, id: first.id }, { ...last, revision: 3 }, { ...last, kind: 'unknown' },
    { ...last, actorId: 'absent' }, { ...last, actorId: ['host'] }, { ...last, timestamp: 'bad' }, { ...last, effects: null },
  ]) expect(() => read({ ...board, history: [first, entry] })).toThrow('Invalid attributed board history.');
  expect(() => read({ ...board, history: [first] })).toThrow('Board revision does not match its history.');
});
