import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { copyObjects, readClip, writeClip } from '../src/client/clipboard';
import { applyRequest, clone, createBoard, type Board, type BoardObject } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const asset = { id: 'a'.repeat(64), mediaType: 'image/png', size: 10, name: 'photo.png' };
const at = (id: string, x: number, y: number, type: BoardObject['type'] = 'note', parent?: string): BoardObject => ({ ...object(id, type), content: { text: `${id} text` }, geometry: { x, y, width: 100, height: 80, rotation: 0 }, ...parent ? { parent } : {},
  incarnation: 0, revision: 0, versions: { text: 0, geometry: 0, style: 0 }, provenance: { createdBy: 'host', createdAt: '2026-11-28T00:00:00.000Z', updatedBy: 'host', updatedAt: '2026-11-28T00:00:00.000Z' } });
function setup(seed: (board: Board) => Board = b => b) {
  let authority = seed(createBoard('Clipboard', actor));
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  return { editor, authority: () => authority };
}
const diagram = (board: Board) => applyRequest(board, { id: 'seed', commands: [
  { type: 'create', object: at('section', 0, 0, 'section') }, { type: 'create', object: at('group', 20, 60, 'group', 'section') },
  { type: 'create', object: at('a', 10, 10, 'note', 'group') }, { type: 'create', object: at('b', 200, 10, 'shape', 'group') }, { type: 'create', object: at('outside', 900, 0) },
  { type: 'connect', connection: { id: 'inner', ends: { source: { objectId: 'a', handle: 'right' }, target: { objectId: 'b', handle: 'left' } }, label: 'calls', style: { stroke: '#26382f', arrow: 'both' } } },
  { type: 'connect', connection: { id: 'outer', ends: { source: { objectId: 'b', handle: 'right' }, target: { objectId: 'outside', handle: 'left' } }, label: '', style: { stroke: '#26382f', arrow: 'end' } } }
] }, actor.id);

it('pastes a section with its contents and inner connectors as new objects, offset from the originals', async () => {
  const { editor, authority } = setup(diagram);
  try {
    // Selecting a container together with something inside it copies that object once.
    const clip = readClip(writeClip(copyObjects(editor.getSnapshot().board, ['section', 'a'])))!;
    const { roots } = editor.paste(clip, { x: 24, y: 24 }); await editor.save();
    const board = authority(), byId = new Map(board.objects.map(o => [o.id, o])), added = board.objects.slice(5);
    expect(roots).toHaveLength(1); expect(added).toHaveLength(4);
    expect(added.map(o => [o.type, o.content.text])).toEqual([['section', 'section text'], ['group', 'group text'], ['note', 'a text'], ['shape', 'b text']]);
    for (const o of added) expect(['section', 'group', 'a', 'b', 'outside']).not.toContain(o.id);
    const [section, group, a, b] = added;
    expect(section).toMatchObject({ parent: null, geometry: { x: 24, y: 24 } });
    expect([must(group, 'group').parent, must(a, 'a').parent, must(b, 'b').parent]).toEqual([must(section, 'section').id, must(group, 'group').id, must(group, 'group').id]);
    expect([must(a, 'a').geometry.x, must(a, 'a').geometry.y]).toEqual([10, 10]);
    expect(board.connections.slice(2)).toEqual([expect.objectContaining({ label: 'calls', style: { stroke: '#26382f', arrow: 'both' }, ends: { source: { objectId: must(a, 'a').id, handle: 'right' }, target: { objectId: must(b, 'b').id, handle: 'left' } } })]);
    expect(board.connections).toHaveLength(3);
    expect(byId.get('section')!.geometry).toMatchObject({ x: 0, y: 0 });
    expect(board.order.slice(-4)).toEqual(added.map(o => o.id));
  } finally { editor.dispose(); }
});
it('pastes an object back into the container it was copied from', async () => {
  const { editor, authority } = setup(diagram);
  try {
    const { roots } = editor.paste(copyObjects(editor.getSnapshot().board, ['a']), { x: 24, y: 24 }); await editor.save();
    expect(authority().objects.find(o => o.id === roots[0])).toMatchObject({ parent: 'group', geometry: { x: 34, y: 34 }, content: { text: 'a text' } });
  } finally { editor.dispose(); }
});
it('pastes the same picture, and leaves out pictures the board does not have', async () => {
  const withImage = (board: Board) => applyRequest(board, { id: 'image', commands: [{ type: 'asset', asset },
    { type: 'create', object: { ...at('photo', 0, 0, 'image'), content: { text: 'photo.png', assetId: asset.id } } }] }, actor.id);
  const source = setup(withImage), clip = copyObjects(source.editor.getSnapshot().board, ['photo']);
  try {
    const { roots, missing } = source.editor.paste(clip, { x: 24, y: 24 }); await source.editor.save();
    expect(missing).toBe(0);
    expect(source.authority().objects.find(o => o.id === roots[0])!.content.assetId).toBe(asset.id);
  } finally { source.editor.dispose(); }
  const other = setup();
  try { expect(other.editor.paste(clip, { x: 24, y: 24 })).toEqual({ roots: [], missing: 1 }); } finally { other.editor.dispose(); }
});
it('ignores clipboard text that is not a valid FRAMES copy', () => {
  expect(readClip('hello')).toBeUndefined();
  expect(readClip('{"format":"something-else"}')).toBeUndefined();
  const clip = copyObjects(setup(diagram).editor.getSnapshot().board, ['a']);
  expect(readClip(JSON.stringify({ ...clip, objects: [{ ...clip.objects[0], geometry: undefined }] }))).toBeUndefined();
  expect(readClip(JSON.stringify({ ...clip, connections: [{ id: 'x' }] }))).toBeUndefined();
});
