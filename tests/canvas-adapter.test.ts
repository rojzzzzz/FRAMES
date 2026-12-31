import { describe, expect, it } from 'vitest';
import { CanvasCache, edgesFor, nodesFor, type CanvasView } from '../src/client/canvas-adapter';
import { Editor } from '../src/client/editor';
import { canvasGeometry, clone, overlay, type Board, type Command, type NewObject } from '../src/domain/board';
import { create, link, room, save } from './board-fixtures';
import { must, object } from './helpers';

const view = (changes: Partial<CanvasView> = {}): CanvasView => ({ selected: [], editing: null, me: 'host', cleared: new Set(), ...changes });
const PICTURE = 'a'.repeat(64), SOURCE = 'b'.repeat(64), at = (x: number, y: number, width = 240, height = 180) => ({ x, y, width, height, rotation: 0 });
const item = (id: string, type: NewObject['type'], more: Partial<NewObject> = {}): Command => create({ ...object(id, type), ...more });

/** One object of every kind far apart, a note inside the section, and a connector between two notes. */
function everyKind(): Board {
  return save(room(), [
    { type: 'asset', asset: { id: PICTURE, name: 'view.png', size: 9, mediaType: 'image/png' } },
    { type: 'asset', asset: { id: SOURCE, name: 'plan.md', size: 9, mediaType: 'text/markdown' } },
    item('section', 'section', { geometry: at(1000, 1000, 600, 500) }), item('inside', 'note', { parent: 'section', geometry: at(20, 60) }),
    item('group', 'group', { geometry: at(2000, 1000) }), item('note', 'note', { geometry: at(0, 0) }), item('other', 'note', { geometry: at(400, 0) }), item('text', 'text', { geometry: at(800, 0) }),
    item('shape', 'shape', { geometry: at(1200, 0), content: { text: 'Box', shape: 'diamond' } }),
    item('table', 'shape', { geometry: at(1600, 0), content: { text: '| a | b |\n| --- | --- |\n| c | d |', shape: 'table' } }),
    item('sticker', 'sticker', { geometry: at(2000, 0), content: { text: '🎉' } }),
    item('stroke', 'stroke', { geometry: at(2400, 0), content: { text: '', points: [[0, 0], [1, 1]] } }),
    item('image', 'image', { geometry: at(0, 400), content: { text: 'view.png', assetId: PICTURE } }),
    item('document', 'document', { geometry: at(400, 400), content: { text: 'plan.md', assetId: SOURCE, images: {} } }),
    item('link', 'link', { geometry: at(800, 400), content: { url: 'https://example.com/a', text: 'Page', preview: { status: 'unavailable', site: 'example.com' } } }),
    { type: 'connect', connection: link('wire', 'note', 'other') },
  ]);
}
/** A page's canvas: maps each board after the last and names the nodes and connectors that were not reused. */
function canvas() {
  const cache = new CanvasCache();
  let nodes = new Map<string, unknown>(), edges = new Map<string, unknown>();
  return (board: Board, shown: CanvasView = view(), edge: string | null = null) => {
    const drawn = nodesFor(board, shown, cache), wires = edgesFor(board, edge, cache);
    const redrawn = [...drawn.filter(node => nodes.get(node.id) !== node), ...wires.filter(wire => edges.get(wire.id) !== wire)].map(({ id }) => id);
    nodes = new Map(drawn.map(node => [node.id, node])); edges = new Map(wires.map(wire => [wire.id, wire]));
    // Whatever was reused must be exactly what a page that starts now would draw.
    expect(drawn).toEqual(nodesFor(board, shown)); expect(wires).toEqual(edgesFor(board, edge));
    return redrawn.sort();
  };
}
const set = (board: Board, objectId: string, field: 'text' | 'style' | 'geometry' | 'name', value: unknown): Command => {
  const target = must(board.objects.find(o => o.id === objectId), objectId);
  return { type: 'set', objectId, field, value, expected: target.versions[field] ?? target.incarnation, incarnation: target.incarnation };
};

describe('what a change redraws', () => {
  it('is nothing when nothing changed', () => {
    const board = everyKind(), draw = canvas();
    expect(draw(board)).toHaveLength(14);
    expect(draw(board)).toEqual([]);
    expect(draw({ ...board, title: 'Renamed', revision: 9 })).toEqual([]);
  });

  const kinds = ['section', 'group', 'inside', 'note', 'text', 'shape', 'table', 'sticker', 'stroke', 'image', 'document', 'link'];
  it.each(kinds.flatMap(id => [
    [id, 'text', id === 'table' ? '| new | b |\n| --- | --- |\n| c | d |' : 'New words'] as const, [id, 'style', { fill: '#dce8f5' }] as const, [id, 'geometry', { width: 300 }] as const, [id, 'name', 'Named'] as const,
  ]))("is only the %s when someone else changes its %s", (id, field, value) => {
    const board = everyKind(), editor = new Editor(board), draw = canvas();
    draw(editor.getSnapshot().board);
    const next = save(board, [set(board, id, field, value)]);
    editor.receive(clone(next));
    expect(draw(editor.getSnapshot().board)).toEqual([id]);
    editor.dispose();
  });

  it('is the selected, typed in, pointed at and circled objects, each time that changes', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    expect(draw(board, view({ selected: ['note'] }))).toEqual(['note']);
    expect(draw(board, view({ selected: ['text'] }))).toEqual(['note', 'text']);
    expect(draw(board, view({ editing: 'text' }))).toEqual(['text']);
    expect(draw(board, view())).toEqual(['text']);
    expect(draw(board, view({ pulse: { id: 'image', key: 1 } }))).toEqual(['image']);
    expect(draw(board, view({ pulse: { id: 'image', key: 2 } }))).toEqual(['image']);
    expect(draw(board, view({ outlined: ['note', 'other'] }))).toEqual(['image', 'note', 'other']);
    expect(draw(board, view({ outlined: ['note', 'other'] }))).toEqual([]);
    expect(draw(board, view(), 'wire')).toEqual(['note', 'other', 'wire']);
  });

  it('is every object when the person looking changes', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    expect(draw(board, view({ me: 'guest' }))).toHaveLength(13);
  });

  it('is the objects whose layer moved, and the connector on them', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    const order = [...board.order], a = order.indexOf('other'), b = order.indexOf('text');
    [order[a], order[b]] = ['text', 'other'];
    expect(draw({ ...board, order })).toEqual(['other', 'text', 'wire']);
  });

  it('is the object a message is about, also when the reader clears it', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    const talked = save(board, [{ type: 'discuss', discussion: { id: 'd', objectId: 'note', message: { id: 'm', text: 'Hello', mentions: [] } } }]);
    const shown = { ...board, discussions: talked.discussions };
    expect(draw(shown)).toEqual(['note']);
    expect(draw(shown, view({ cleared: new Set(['m']) }))).toEqual(['note']);
  });

  it('is the object an agent changed for review, and again once someone decides', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    const changed = save(board, [set(board, 'note', 'text', 'Agent words')], 'bot');
    draw(changed);
    expect(must(nodesFor(changed, view()).find(node => node.id === 'note'), 'note').data.review).toEqual({ objectId: 'note', requestId: 'save-2' });
    const entry = must(changed.history.at(-1), 'entry');
    const decided: Board = { ...changed, history: [...changed.history, { id: 'keep', revision: 3, actorId: 'host', timestamp: entry.timestamp, kind: 'change', effects: [],
      resolution: { taskId: entry.taskId ?? entry.id, revision: 2, id: 'note', field: 'text', against: 2, choice: 'keep' } }] };
    expect(draw(decided)).toEqual(['note']);
  });

  it('is the file whose name or type changed', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    const source = must(board.assets[SOURCE], 'source');
    const renamed = { ...board, assets: { ...board.assets, [SOURCE]: { ...source, name: 'renamed.md' } } };
    expect(draw(renamed)).toEqual(['document']);
    expect(draw({ ...board, assets: { ...board.assets, [SOURCE]: { ...source, name: 'renamed.md', mediaType: 'text/html' } } })).toEqual(['document']);
  });

  it('is what a loaded or moved picture is under, and nothing far from it', () => {
    let board = everyKind();
    board = save(board, [item('mark', 'stroke', { geometry: at(100, 450, 64, 48), content: { text: '', points: [[0, 0], [1, 1]] } })]);
    const draw = canvas(); draw(board);
    const imageSizes = new Map([[PICTURE, { width: 240, height: 180 }]]);
    expect(draw(board, view({ imageSizes }))).toEqual(['mark']);
    const away = save(board, [set(board, 'image', 'geometry', { x: 5000 })]), objects = board.objects.map(o => o.id === 'image' ? must(away.objects.find(n => n.id === 'image'), 'image') : o);
    expect(draw({ ...board, objects }, view({ imageSizes }))).toEqual(['image', 'mark']);
  });

  it('is a live link inside a section when only the section moves, because its page is placed on the board', () => {
    const board = save(everyKind(), [item('video', 'link', { parent: 'section', geometry: at(10, 10, 640, 400), content: { url: 'https://vimeo.com/76979871', text: 'Film', preview: { status: 'unavailable', site: 'vimeo.com' } } })]);
    const draw = canvas(), shown = view({ live: new Set(['video']) }); draw(board, shown);
    const moved = { ...board, objects: board.objects.map(o => o.id === 'section' ? { ...o, geometry: { ...o.geometry, x: 3000 } } : o) };
    expect(draw(moved, shown)).toEqual(['section', 'video']);
    expect(must(nodesFor(moved, shown).find(node => node.id === 'video'), 'video').style).toMatchObject({ left: 3010, top: 1010 });
  });

  it('is the numbered name of an unsaved object once an earlier one is gone', () => {
    const blank = (id: string): Command => create({ ...object(id), content: { text: '' } });
    const base = room(), both = overlay(base, [blank('one'), blank('two')]), draw = canvas();
    draw(both);
    expect(nodesFor(both, view()).map(node => node.ariaLabel)).toEqual(['Note 1', 'Note 2']);
    const left = { ...both, objects: both.objects.slice(1), order: ['two'] };
    expect(draw(left)).toEqual(['two']);
    expect(must(nodesFor(left, view())[0], 'two').ariaLabel).toBe('Note 1');
  });

  it('is a connector whose label, colour or end changed', () => {
    const board = everyKind(), draw = canvas(); draw(board);
    const wire = must(board.connections[0], 'wire');
    expect(draw({ ...board, connections: [{ ...wire, label: 'then' }] })).toEqual(['wire']);
    expect(draw({ ...board, connections: [{ ...wire, style: { stroke: '#a23c2c', arrow: 'both' } }] })).toEqual(['wire']);
    expect(draw({ ...board, connections: [] })).toEqual([]);
    expect(draw(board)).toEqual(['wire']);
  });
});

it('finds the place of a nested object in a list made once for the board', () => {
  const board = everyKind(), byId = new Map(board.objects.map(o => [o.id, o]));
  expect(canvasGeometry(board, 'inside', byId)).toEqual(at(1020, 1060));
  expect(canvasGeometry(board, 'inside')).toEqual(at(1020, 1060));
});
