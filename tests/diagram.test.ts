import { describe, it, expect } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { object } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const apply = (board: Board, ...commands: Command[]) => applyRequest(board, { id: crypto.randomUUID(), commands }, actor.id);
const link = (id: string, source: string, target: string) => ({
  id, ends: { source: { objectId: source, handle: 'right' as const }, target: { objectId: target, handle: 'left' as const } },
  label: '', style: { stroke: '#26382f', arrow: 'end' as const }
});
const twoNotes = () => apply(createBoard('Diagram', actor), { type: 'create', object: object('a') }, { type: 'create', object: object('b') });

describe('connectors', () => {
  it('binds a connector to object identities so it survives moves and reopening', () => {
    let board = apply(twoNotes(), { type: 'connect', connection: { ...link('a-b', 'a', 'b'), future: { keep: 1 } } });
    const a = board.objects.find(o => o.id === 'a')!;
    board = apply(board, { type: 'set', objectId: 'a', field: 'geometry', value: { x: 900 }, expected: a.versions.geometry, incarnation: a.incarnation });
    const reopened = parseBoard(serializeBoard(board));
    expect(reopened.connections).toHaveLength(1);
    expect(reopened.connections[0]).toMatchObject({ id: 'a-b', ends: { source: { objectId: 'a', handle: 'right' }, target: { objectId: 'b', handle: 'left' } }, future: { keep: 1 }, provenance: { createdBy: actor.id } });
  });
  it('rejects connectors to missing objects and removal of a still-connected object', () => {
    const board = apply(twoNotes(), { type: 'connect', connection: link('a-b', 'a', 'b') });
    expect(() => apply(board, { type: 'connect', connection: link('a-x', 'a', 'missing') })).toThrow();
    const b = board.objects.find(o => o.id === 'b')!, connection = board.connections[0];
    expect(() => apply(board, { type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation })).toThrow();
    const removed = apply(board, { type: 'disconnect', connectionId: 'a-b', expected: connection.revision, incarnation: connection.incarnation }, { type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation });
    expect(removed.connections).toEqual([]); expect(removed.tombstones['a-b']).toBe(removed.revision);
    expect(() => apply(removed, { type: 'connect', connection: link('a-b', 'a', 'a') })).toThrow();
  });
  it('edits connector style, label and bindings with field revisions and attribution', () => {
    const board = apply(apply(twoNotes(), { type: 'create', object: object('c') }), { type: 'connect', connection: link('a-b', 'a', 'b') });
    const connection = board.connections[0];
    const edited = apply(board,
      { type: 'set-connection', connectionId: 'a-b', field: 'ends', value: { target: { objectId: 'c', handle: 'top' } }, expected: connection.versions.ends, incarnation: connection.incarnation },
      { type: 'set-connection', connectionId: 'a-b', field: 'style', value: { arrow: 'both' }, expected: connection.versions.style, incarnation: connection.incarnation },
      { type: 'set-connection', connectionId: 'a-b', field: 'label', value: 'depends on', expected: connection.versions.label, incarnation: connection.incarnation });
    expect(edited.connections[0]).toMatchObject({ ends: { source: { objectId: 'a' }, target: { objectId: 'c', handle: 'top' } }, style: { arrow: 'both', stroke: '#26382f' }, label: 'depends on', revision: edited.revision });
    expect(() => apply(edited, { type: 'set-connection', connectionId: 'a-b', field: 'label', value: 'stale', expected: connection.versions.label, incarnation: connection.incarnation })).toThrow('newer');
  });
});
