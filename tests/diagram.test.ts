import { describe, it, expect } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const apply = (board: Board, ...commands: Command[]) => applyRequest(board, { id: crypto.randomUUID(), commands }, actor.id);
const link = (id: string, source: string, target: string) => ({
  id, ends: { source: { objectId: source, handle: 'right' as const }, target: { objectId: target, handle: 'left' as const } },
  label: '', style: { stroke: '#26382f', arrow: 'end' as const }
});
const twoNotes = () => apply(createBoard('Diagram', actor), { type: 'create', object: object('a') }, { type: 'create', object: object('b') });

describe('image assets', () => {
  const sha = 'a'.repeat(64);
  const asset = { id: sha, mediaType: 'image/png', size: 68, name: 'C:\\Users\\someone\\Desktop\\diagram.png' };
  const image = { ...object('image', 'image'), content: { text: 'Architecture', assetId: sha } };
  it('registers an asset with a portable relative reference that images can use', () => {
    const board = parseBoard(serializeBoard(apply(createBoard('Diagram', actor), { type: 'asset', asset: { ...asset, ...{ future: true } } }, { type: 'create', object: image })));
    expect(board.assets[sha]).toEqual({ id: sha, mediaType: 'image/png', size: 68, name: 'diagram.png', path: `assets/${sha}.png`, future: true, provenance: { createdBy: actor.id, createdAt: board.updatedAt } });
    expect(must(board.objects[0], 'board.objects[0]').content).toEqual({ text: 'Architecture', assetId: sha });
    expect(apply(board, { type: 'asset', asset })).toMatchObject({ assets: board.assets });
  });
  it('rejects images without a registered image and invalid file assets', () => {
    expect(() => apply(createBoard('Diagram', actor), { type: 'create', object: image })).toThrow('image');
    expect(() => apply(createBoard('Diagram', actor), { type: 'asset', asset: { ...asset, mediaType: 'text/html' } }, { type: 'create', object: image })).toThrow('image');
    for (const bad of [{ ...asset, id: 'not-a-hash' }, { ...asset, mediaType: 'application/xml' }, { ...asset, size: -1 }, { ...asset, path: 'C:/elsewhere.png' }]) {
      expect(() => apply(createBoard('Diagram', actor), { type: 'asset', asset: bad })).toThrow();
    }
    const damaged = JSON.parse(serializeBoard(apply(createBoard('Diagram', actor), { type: 'asset', asset })));
    damaged.assets[sha].path = 'C:\\Users\\someone\\board\\asset.png';
    expect(() => parseBoard(JSON.stringify(damaged))).toThrow();
  });
});

describe('groups and sections', () => {
  const container = (id: string, type: 'group' | 'section', parent?: string) => ({ ...object(id, type), ...(parent ? { parent } : {}) });
  const nested = () => apply(createBoard('Diagram', actor),
    { type: 'create', object: container('section', 'section') },
    { type: 'create', object: container('group', 'group', 'section') },
    { type: 'create', object: { ...object('note'), parent: 'group' } });
  it('nests objects in groups inside sections and keeps the structure after reopening', () => {
    const board = parseBoard(serializeBoard(nested()));
    expect(board.objects.map(o => [o.id, o.parent ?? null])).toEqual([['section', null], ['group', 'section'], ['note', 'group']]);
    const note = board.objects.find(o => o.id === 'note')!;
    const moved = apply(board, { type: 'set', objectId: 'note', field: 'parent', value: 'section', expected: must(note.versions.parent, 'note.versions.parent'), incarnation: note.incarnation });
    expect(moved.objects.find(o => o.id === 'note')).toMatchObject({ parent: 'section', provenance: { updatedBy: actor.id } });
    const out = apply(moved, { type: 'set', objectId: 'note', field: 'parent', value: null, expected: moved.revision, incarnation: note.incarnation });
    expect(out.objects.find(o => o.id === 'note')!.parent).toBeNull();
  });
  it('only places objects in existing containers without cycles or orphans', () => {
    const board = nested(), at = (id: string) => board.objects.find(o => o.id === id)!;
    const parent = (objectId: string, value: unknown) => ({ type: 'set' as const, objectId, field: 'parent' as const, value, expected: must(at(objectId).versions.parent, 'parent version'), incarnation: at(objectId).incarnation });
    expect(() => apply(board, parent('group', 'note'))).toThrow('group or section');
    expect(() => apply(board, parent('section', 'group'))).toThrow('group or section');
    expect(() => apply(board, parent('note', 'missing'))).toThrow('group or section');
    expect(() => apply(board, { type: 'delete', objectId: 'group', expected: at('group').revision, incarnation: at('group').incarnation })).toThrow('group or section');
    const ungrouped = apply(board, parent('note', 'section'), { type: 'delete', objectId: 'group', expected: at('group').revision, incarnation: at('group').incarnation });
    expect(ungrouped.objects.map(o => o.id)).toEqual(['section', 'note']);
  });
  it('reads earlier boards without container fields as top-level objects', () => {
    const board = apply(createBoard('Diagram', actor), { type: 'create', object: object('note') }), legacy = JSON.parse(serializeBoard(board));
    delete legacy.objects[0].versions.parent; delete legacy.objects[0].parent;
    const reopened = parseBoard(JSON.stringify(legacy)), note = must(reopened.objects[0], 'reopened.objects[0]');
    const grouped = apply(reopened, { type: 'create', object: container('group', 'group') }, { type: 'set', objectId: 'note', field: 'parent', value: 'group', expected: note.incarnation, incarnation: note.incarnation });
    expect(grouped.objects.find(o => o.id === 'note')!.parent).toBe('group');
  });
});

describe('connectors', () => {
  it('binds a connector to object identities so it survives moves and reopening', () => {
    let board = apply(twoNotes(), { type: 'connect', connection: { ...link('a-b', 'a', 'b'), ...{ future: { keep: 1 } } } });
    const a = board.objects.find(o => o.id === 'a')!;
    board = apply(board, { type: 'set', objectId: 'a', field: 'geometry', value: { x: 900 }, expected: a.versions.geometry, incarnation: a.incarnation });
    const reopened = parseBoard(serializeBoard(board));
    expect(reopened.connections).toHaveLength(1);
    expect(reopened.connections[0]).toMatchObject({ id: 'a-b', ends: { source: { objectId: 'a', handle: 'right' }, target: { objectId: 'b', handle: 'left' } }, future: { keep: 1 }, provenance: { createdBy: actor.id } });
  });
  it('rejects connectors to missing objects and removal of a still-connected object', () => {
    const board = apply(twoNotes(), { type: 'connect', connection: link('a-b', 'a', 'b') });
    expect(() => apply(board, { type: 'connect', connection: link('a-x', 'a', 'missing') })).toThrow();
    const b = board.objects.find(o => o.id === 'b')!, connection = must(board.connections[0], 'board.connections[0]');
    expect(() => apply(board, { type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation })).toThrow();
    const removed = apply(board, { type: 'disconnect', connectionId: 'a-b', expected: connection.revision, incarnation: connection.incarnation }, { type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation });
    expect(removed.connections).toEqual([]); expect(removed.tombstones['a-b']).toBe(removed.revision);
    expect(() => apply(removed, { type: 'connect', connection: link('a-b', 'a', 'a') })).toThrow();
  });
  it('edits connector style, label and bindings with field revisions and attribution', () => {
    const board = apply(apply(twoNotes(), { type: 'create', object: object('c') }), { type: 'connect', connection: link('a-b', 'a', 'b') });
    const connection = must(board.connections[0], 'board.connections[0]');
    const edited = apply(board,
      { type: 'set-connection', connectionId: 'a-b', field: 'ends', value: { target: { objectId: 'c', handle: 'top' } }, expected: connection.versions.ends, incarnation: connection.incarnation },
      { type: 'set-connection', connectionId: 'a-b', field: 'style', value: { arrow: 'both' }, expected: connection.versions.style, incarnation: connection.incarnation },
      { type: 'set-connection', connectionId: 'a-b', field: 'label', value: 'depends on', expected: connection.versions.label, incarnation: connection.incarnation });
    expect(edited.connections[0]).toMatchObject({ ends: { source: { objectId: 'a' }, target: { objectId: 'c', handle: 'top' } }, style: { arrow: 'both', stroke: '#26382f' }, label: 'depends on', revision: edited.revision });
    expect(() => apply(edited, { type: 'set-connection', connectionId: 'a-b', field: 'label', value: 'stale', expected: connection.versions.label, incarnation: connection.incarnation })).toThrow('newer');
  });
});
