import { must } from './helpers';
import { it, expect } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, versionOf, objectName } from '../src/domain/board';
import { newObject } from '../src/client/editor';
it('keeps automatic numbers after deletion and reload; renames are versioned and undoable', () => {
 let b = createBoard('Names', { id: 'host', name: 'Host', kind: 'human' });
 const add = (id: string) => { const o = newObject(b, id, 'shape', { x: 0, y: 0, width: 180, height: 180, rotation: 0 }, null); o.id = id; o.content.shape = 'rectangle'; b = applyRequest(b, { id: crypto.randomUUID(), commands: [{ type: 'create', object: o }] }, 'host'); };
 add('one'); add('two');
 expect(b.objects.map(o => objectName(b, o))).toEqual(['Rectangle 1', 'Rectangle 2']);
 const one = must(b.objects[0], 'b.objects[0]');
 b = applyRequest(b, { id: 'delete', commands: [{ type: 'delete', objectId: one.id, expected: one.revision, incarnation: one.incarnation }] }, 'host');
 b = parseBoard(serializeBoard(b)); add('three');
 expect(b.objects.map(o => objectName(b, o))).toEqual(['Rectangle 2', 'Rectangle 3']);
 const o = must(b.objects[0], 'b.objects[0]');
 const command = { type: 'set' as const, objectId: o.id, field: 'name' as const, value: 'Launch', expected: versionOf(o, 'name'), incarnation: o.incarnation };
 b = applyRequest(b, { id: 'rename', commands: [command] }, 'host');
 expect(objectName(parseBoard(serializeBoard(b)), must(b.objects[0], 'b.objects[0]'))).toBe('Launch');
 expect(() => applyRequest(b, { id: 'late', commands: [command] }, 'host')).toThrow(/newer/);
 b = applyRequest(b, { id: 'undo', commands: [], revert: b.revision }, 'host');
 expect(objectName(b, must(b.objects[0], 'b.objects[0]'))).toBe('Rectangle 2');
});

