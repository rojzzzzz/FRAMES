import { it, expect } from 'vitest';
import { Editor, newObject } from '../src/client/editor';
import { applyRequest, clone, createBoard, type Board, type BoardObject, type ChangeRequest } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const at = (id: string, x: number, y: number, type: BoardObject['type'] = 'note'): BoardObject => ({ ...object(id, type), geometry: { x, y, width: 100, height: 80, rotation: 0 }, incarnation: 0, revision: 0, versions: { text: 0, geometry: 0, style: 0 }, provenance: { createdBy: 'host', createdAt: '2026-11-28T00:00:00.000Z', updatedBy: 'host', updatedAt: '2026-11-28T00:00:00.000Z' } });
function setup(...objects: BoardObject[]) {
  let authority: Board = createBoard('Diagram', actor);
  if (objects.length) authority = applyRequest(authority, { id: 'initial', commands: objects.map(o => ({ type: 'create' as const, object: o })) }, actor.id);
  const requests: ChangeRequest[] = [];
  const editor = new Editor(authority, async request => { requests.push(clone(request)); authority = applyRequest(authority, request, actor.id); return clone(authority); });
  return { editor, requests, authority: () => authority, get: (id: string) => authority.objects.find(o => o.id === id)! };
}
const position = (o: BoardObject) => [o.geometry.x, o.geometry.y];

it('groups objects into one container with relative positions and ungroups them in place', async () => {
  const { editor, get, authority } = setup(at('a', 100, 100), at('b', 300, 220));
  try {
    const group = editor.group(['a', 'b'])!; await editor.save();
    expect(get(group)).toMatchObject({ type: 'group', geometry: { x: 76, y: 76, width: 348, height: 248 } });
    expect([get('a').parent, get('b').parent]).toEqual([group, group]);
    expect([position(get('a')), position(get('b'))]).toEqual([[24, 24], [224, 144]]);
    expect(authority().order).toEqual([group, 'a', 'b']);
    editor.update(group, 'geometry', { x: 576 }); await editor.save();
    expect(position(get('a'))).toEqual([24, 24]);
    editor.ungroup(group); await editor.save();
    expect(authority().objects.map(o => [o.id, o.parent ?? null, ...position(o)])).toEqual([['a', null, 600, 100], ['b', null, 800, 220]]);
  } finally { editor.dispose(); }
});
it('keeps an object where it is when it moves into or out of a section, including nested groups', async () => {
  const { editor, get } = setup(at('section', 0, 0, 'section'), at('a', 400, 300), at('b', 600, 300));
  try {
    editor.update('section', 'geometry', { width: 1000, height: 800 });
    const group = editor.group(['a', 'b'])!;
    editor.reparent(group, 'section'); await editor.save();
    expect(get(group).parent).toBe('section'); expect(get('a').parent).toBe(group);
    expect(editor.absolute('a')).toMatchObject({ x: 400, y: 300 });
    editor.reparent('a', null); await editor.save();
    expect(get('a').parent).toBeNull(); expect(position(get('a'))).toEqual([400, 300]);
  } finally { editor.dispose(); }
});
it('removes the connectors and contents of a removed object in the same save', async () => {
  const { editor, authority, requests } = setup(at('a', 0, 0), at('b', 300, 0), at('c', 600, 0));
  try {
    editor.connect('a', 'b'); const second = editor.connect('b', 'c', 'bottom', 'top'); await editor.save();
    expect(authority().connections.map(c => [c.ends.source.objectId, c.ends.target.objectId])).toEqual([['a', 'b'], ['b', 'c']]);
    editor.updateConnection(second, 'style', { arrow: 'both' }); editor.updateConnection(second, 'label', 'then'); await editor.save();
    expect(authority().connections[1]).toMatchObject({ label: 'then', style: { arrow: 'both' }, ends: { source: { handle: 'bottom' }, target: { handle: 'top' } } });
    const group = editor.group(['a'])!; await editor.save();
    const before = requests.length; editor.remove(group); await editor.save();
    expect(requests.length).toBe(before + 1);
    expect(authority().objects.map(o => o.id)).toEqual(['b', 'c']); expect(authority().connections.map(c => c.id)).toEqual([second]);
  } finally { editor.dispose(); }
});
it('shows other participants\' unrelated changes during a connector draft without overwriting the draft', async () => {
  const { editor, authority } = setup(at('a', 0, 0), at('b', 300, 0), at('c', 600, 0));
  try {
    const link = editor.connect('a', 'b'), other = editor.connect('b', 'c'); await editor.save();
    editor.updateConnection(link, 'label', 'local draft');
    const c = authority().objects.find(o => o.id === 'c')!, second = authority().connections.find(x => x.id === other)!;
    let remote = applyRequest(authority(), { id: 'other-text', commands: [
      { type: 'set', objectId: 'c', field: 'text', value: 'remote', expected: c.versions.text, incarnation: c.incarnation },
      { type: 'set-connection', connectionId: other, field: 'label', value: 'remote elsewhere', expected: second.versions.label, incarnation: second.incarnation }] }, actor.id);
    expect(editor.receive(remote)).toBe(true);
    expect(editor.getSnapshot().board.objects.find(o => o.id === 'c')!.content.text).toBe('remote');
    expect(must(editor.getSnapshot().board.connections[1], 'editor.getSnapshot().board.connections[1]').label).toBe('remote elsewhere');
    expect(must(editor.getSnapshot().board.connections[0], 'editor.getSnapshot().board.connections[0]').label).toBe('local draft');
    const connection = must(remote.connections[0], 'remote.connections[0]');
    remote = applyRequest(remote, { id: 'other-label', commands: [{ type: 'set-connection', connectionId: link, field: 'label', value: 'remote label', expected: connection.versions.label, incarnation: connection.incarnation }] }, actor.id);
    editor.receive(remote);
    expect(must(editor.getSnapshot().board.connections[0], 'editor.getSnapshot().board.connections[0]').label).toBe('local draft');
    expect(editor.getSnapshot().board.revision).toBe(remote.revision - 1);
  } finally { editor.dispose(); }
});
it('keeps a draft connector out of a remote board that removed one of its ends', async () => {
  const { editor, authority } = setup(at('a', 0, 0), at('b', 300, 0));
  try {
    editor.connect('a', 'b');
    const b = authority().objects.find(o => o.id === 'b')!;
    const remote = applyRequest(authority(), { id: 'remove-b', commands: [{ type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation }] }, actor.id);
    editor.receive(remote);
    expect(editor.getSnapshot().board.objects.map(o => o.id)).toEqual(['a', 'b']);
    expect(editor.getSnapshot().board.connections).toHaveLength(1);
  } finally { editor.dispose(); }
});
it('adds an image together with its asset registration', async () => {
  const { editor, authority, requests } = setup();
  try {
    const asset = { id: 'e'.repeat(64), mediaType: 'image/png', size: 10, name: 'photo.png' };
    const image = editor.addImage(asset, { x: 10, y: 20, width: 640, height: 480 });
    expect(editor.getSnapshot().board.assets[asset.id]).toMatchObject({ path: `assets/${asset.id}.png` });
    await editor.save();
    expect(must(requests[0], 'requests[0]').commands.map(c => c.type)).toEqual(['asset', 'create']);
    expect(authority().objects[0]).toMatchObject({ id: image, type: 'image', content: { assetId: asset.id, text: 'photo.png' }, geometry: { width: 640, height: 480 } });
  } finally { editor.dispose(); }
});
it('settles a dragged object into the innermost section and back onto the canvas', async () => {
  const { editor, get } = setup(at('outer', 0, 0, 'section'), at('inner', 10, 10, 'section'), at('a', 20, 20));
  try {
    editor.update('outer', 'geometry', { width: 600, height: 500 });
    editor.update('inner', 'geometry', { width: 300, height: 250 });
    editor.reparent('inner', 'outer');
    editor.settle(['a']); await editor.save();
    expect(get('a').parent).toBe('inner');
    expect(editor.absolute('a')).toMatchObject({ x: 20, y: 20 });
    editor.update('a', 'geometry', { x: 900, y: 900 });
    editor.settle(['a']); await editor.save();
    expect(get('a').parent).toBeNull();
    expect(editor.absolute('a')).toMatchObject({ x: 910, y: 910 });
  } finally { editor.dispose(); }
});
it('edits table rows and columns while preserving cell size and other geometry', async () => {
  const table = at('table', 20, 30, 'shape');
  table.content = { text: '| A | B |\n| --- | --- |\n| C | D |', shape: 'table' };
  const { editor, get } = setup(table);
  try {
    editor.editCells('table', { type: 'insert-row', at: 1 }); await editor.save();
    expect(get('table').content.text).toBe('| A | B |\n| --- | --- |\n|  |  |\n| C | D |');
    expect(get('table').geometry).toEqual({ x: 20, y: 30, width: 100, height: 120, rotation: 0 });
    editor.editCells('table', { type: 'delete-column', at: 0 }); await editor.save();
    expect(get('table').content.text).toBe('| B |\n| --- |\n|  |\n| D |');
    expect(get('table').geometry.width).toBe(64);
  } finally { editor.dispose(); }
});

it('adds a centered circle with its default size and explicit outline', async () => {
  const { editor, get } = setup();
  try {
    editor.add(newObject(editor.getSnapshot().board, 'circle', 'shape', { shape: 'circle', center: { x: 400, y: 300 } }));
    await editor.save();
    expect(get('circle')).toMatchObject({ content: { shape: 'circle', text: '' }, geometry: { x: 310, y: 210, width: 180, height: 180, rotation: 0 } });
  } finally { editor.dispose(); }
});
