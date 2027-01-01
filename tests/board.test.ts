import './board-types';
import { describe, it, expect } from 'vitest';
import { applyRequest, clone, createBoard, diff, parseBoard, serializeBoard, setLocal } from '../src/domain/board';
import { resizeGeometry } from '../src/client/geometry';
import { bounds } from '../src/domain/board-region';
import { must, object  } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const, extensions: { unknown: true } };
const fresh = () => createBoard('Project café', actor);
describe('versioned semantic document', () => {
  it('opens a newer saved board and retains unknown properties through an edit and save', () => {
    const initial = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
    const saved = {
      ...initial, futureBoard: { enabled: true },
      objects: initial.objects.map(note => ({ ...note, futureObject: 7, content: { ...note.content, futureContent: ['new'] } })),
      history: initial.history.map(entry => ({ ...entry, futureHistory: 'retain' })),
    };
    const opened = parseBoard(JSON.stringify(saved));
    const edited = applyRequest(opened, { id: 'rename', commands: [{ type: 'set-title', title: 'Edited board', expected: 0 }] }, actor.id);
    const reopened = parseBoard(serializeBoard(edited));
    expect(reopened).toMatchObject({ title: 'Edited board', futureBoard: { enabled: true } });
    expect(reopened.objects[0]).toMatchObject({ futureObject: 7, content: { futureContent: ['new'] } });
    expect(reopened.history[0]).toMatchObject({ futureHistory: 'retain' });
  });
  it('keeps unknown object types, shape kinds and fields when reopening a saved board', () => {
    const initial = applyRequest(fresh(), { id: 'create', commands: [
      { type: 'create', object: object('future') },
      { type: 'create', object: { ...object('shape', 'shape'), content: { text: 'Outline', shape: 'future-outline' } } },
    ] }, actor.id);
    // Future types enter through the saved-file boundary, never through a typed literal.
    const future = { ...must(initial.objects[0], 'initial.objects[0]'), type: 'future-widget' };
    const raw = { ...initial, objects: [future, ...initial.objects.slice(1)], history: initial.history.map(entry => ({
      ...entry, effects: entry.effects.map(effect => ({ ...effect,
        ...(effect.target === 'object' && effect.objectId === 'future' ? { after: { exists: true, value: future } } : {}),
        futureEffect: { enabled: true },
      })),
    })) };
    const opened = parseBoard(JSON.stringify(raw));
    const edited = applyRequest(opened, { id: 'rename', commands: [{ type: 'set-title', title: 'Still editable', expected: 0 }] }, actor.id);
    const reopened = parseBoard(serializeBoard(edited));
    expect(reopened.objects[0]?.type).toBe('future-widget');
    expect(reopened.objects[1]?.content.shape).toBe('future-outline');
    expect(reopened.history[0]?.effects[0]).toHaveProperty('futureEffect', { enabled: true });
    expect(reopened.history[0]?.effects[1]).toHaveProperty('futureEffect', { enabled: true });
    expect(reopened.title).toBe('Still editable');
  });
  it.each([
    { target: 'field', objectId: 'note', field: 'text' },
    { target: 'connection-field', connectionId: 'link', field: 'label' },
  ])('rejects a saved $target effect without its incarnation', identity => {
    const initial = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
    const saved = { ...initial, history: initial.history.map(entry => ({ ...entry, effects: [{
      ...identity, before: { exists: true, value: 'Before' }, after: { exists: true, value: 'After' }, beforeVersion: 0,
    }] })) };
    expect(() => parseBoard(JSON.stringify(saved))).toThrow('Invalid structured history change.');
  });
  it('preserves extension metadata and original identity while journaling content, transforms and layers', () => {
    const base = { ...fresh(), extensions: { vendor: { future: [null, 0, false, 'ñ'] } }, unknownTop: { keep: true } };
    const sha = 'b'.repeat(64);
    base.assets = { [sha]: { id: sha, mediaType: 'image/png', size: 9, name: 'original.png', path: `assets/${sha}.png`,
      provenance: { createdBy: actor.id, createdAt: base.createdAt }, ...{ future: 7 } } };
    const originalNote = object('note-1');
    const note = { ...originalNote, content: { ...originalNote.content, future: { citation: 'preserve' } },
      geometry: { ...originalNote.geometry, future: [1, 2] }, style: { ...originalNote.style, future: { token: 'warm' } },
      provenance: { unknownCreatorMetadata: { origin: 9 } } };
    let board = applyRequest(base, { id: 'create', commands: [{ type: 'create', object: note }, { type: 'create', object: object('shape-1', 'shape') }] }, actor.id);
    const original = must(clone(board.objects[0]), 'clone(board.objects[0])');
    board = applyRequest(board, { id: 'edit', commands: [
      { type: 'set', objectId: 'note-1', field: 'text', expected: original.versions.text, incarnation: original.incarnation, value: 'Human text · café' },
      { type: 'set', objectId: 'note-1', field: 'geometry', expected: original.versions.geometry, incarnation: original.incarnation, value: { x: -20, y: 340, width: 350, height: 210, rotation: 45 } },
      { type: 'order', order: ['shape-1', 'note-1'], expected: board.orderRevision }
    ] }, actor.id);
    expect(parseBoard(serializeBoard(board))).toEqual(board);
    expect(board.extensions).toEqual(base.extensions); expect(board).toHaveProperty('unknownTop', base.unknownTop); expect(board.assets).toEqual(base.assets);
    expect(must(board.objects[0], 'board.objects[0]').content).toHaveProperty('future', note.content.future);
    expect(must(board.objects[0], 'board.objects[0]').geometry).toHaveProperty('future', note.geometry.future);
    expect(must(board.objects[0], 'board.objects[0]').style).toHaveProperty('future', note.style.future);
    expect(must(board.objects[0], 'board.objects[0]').provenance).toHaveProperty('unknownCreatorMetadata', { origin: 9 });
    expect(must(board.objects[0], 'board.objects[0]').provenance.createdAt).toBe(original.provenance.createdAt); expect(must(board.objects[0], 'board.objects[0]').id).toBe(original.id);
    expect(board.history[1]).toMatchObject({ actorId: actor.id, revision: 2, effects: [{ target: 'field', before: { value: 'Original · 日本語' }, after: { value: 'Human text · café' } }, {}, { target: 'order-change' }] });
    expect(board.order).toEqual(['shape-1', 'note-1']);
    expect(applyRequest(board, { id: 'create', commands: [{ type: 'create', object: note }, { type: 'create', object: object('shape-1', 'shape') }] }, actor.id)).toEqual(board);
  });
  it('rejects a stale field atomically while accepting independent content and geometry', () => {
    const base = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id), note = must(base.objects[0], 'base.objects[0]');
    const geometry = { type: 'set' as const, objectId: note.id, field: 'geometry' as const, expected: note.versions.geometry, incarnation: note.incarnation, value: { x: 400 } };
    const changed = applyRequest(base, { id: 'human', commands: [{ type: 'set', objectId: note.id, field: 'text', expected: note.versions.text, incarnation: note.incarnation, value: 'Newer human work' }] }, actor.id);
    const independent = applyRequest(changed, { id: 'move', commands: [geometry] }, actor.id);
    expect(must(independent.objects[0], 'independent.objects[0]').content.text).toBe('Newer human work'); expect(must(independent.objects[0], 'independent.objects[0]').geometry.x).toBe(400);
    const before = clone(independent);
    expect(() => applyRequest(independent, { id: 'stale', commands: [{ ...geometry, expected: must(independent.objects[0], 'independent.objects[0]').versions.geometry, value: { y: 800 } }, { type: 'set', objectId: note.id, field: 'text', expected: 1, incarnation: note.incarnation, value: 'Stale overwrite' }] }, actor.id)).toThrow('newer');
    expect(independent).toEqual(before);
  });
  it('keeps removed identities tombstoned and rejects incompatible or invalid saved data', () => {
    let board = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
    board = applyRequest(board, { id: 'delete', commands: [{ type: 'delete', objectId: 'note', expected: 1, incarnation: 1 }] }, actor.id);
    expect(board.order).toEqual([]); expect(board.tombstones['note']).toBe(2);
    expect(() => applyRequest(board, { id: 'reuse', commands: [{ type: 'create', object: object('note') }] }, actor.id)).toThrow('identity');
    for (const damage of [(b: any) => b.version = 3, (b: any) => b.version = '2', (b: any) => b.version = 0, (b: any) => b.order = ['missing'], (b: any) => b.revision = 500, (b: any) => b.history[0].effects[0].after = { exists: true }]) {
      const broken = clone(board); damage(broken); expect(() => parseBoard(JSON.stringify(broken))).toThrow();
    }
  });
  it('keeps legacy typography extensions when editing an unrelated color', () => {
    let base = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
    must(base.objects[0], 'base.objects[0]').style.textSize = 'large';
    must(base.objects[0], 'base.objects[0]').style.textStyle = { vendor: 'handwritten' };
    base = parseBoard(serializeBoard(base));
    const local = clone(base);
    local.objects[0] = setLocal(must(local.objects[0], 'local.objects[0]'), 'style', { color: '#2f5f8f' });
    const saved = applyRequest(base, { id: 'color', commands: diff(base, local) }, actor.id);
    expect(must(saved.objects[0], 'saved.objects[0]').style).toMatchObject({ color: '#2f5f8f', textSize: 'large', textStyle: { vendor: 'handwritten' } });
  });
  it('diffs only semantic fields and keeps unknown fields out of client updates', () => {
    const base = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
    const local = clone(base); local.objects[0] = setLocal(must(local.objects[0], 'local.objects[0]'), 'geometry', { rotation: 30 });
    const commands = diff(base, local); expect(commands).toHaveLength(1); expect(commands[0]).toMatchObject({ type: 'set', field: 'geometry', value: { rotation: 30 } });
    expect(Object.keys((commands[0] as any).value)).toEqual(['x', 'y', 'width', 'height', 'rotation']);
  });
});
it('resizes rotated objects without moving the opposite corner and bounds their visual extents', () => {
  for (const rotation of [0, 45, 90, 270]) for (const sx of [-1, 1] as const) for (const sy of [-1, 1] as const) {
    const start = { x: 100, y: 90, width: 240, height: 180, rotation }, next = resizeGeometry(start, 32, 25, sx, sy), angle = rotation * Math.PI / 180;
    const anchor = (g: typeof start) => ({ x: g.x + g.width / 2 - sx * g.width / 2 * Math.cos(angle) + sy * g.height / 2 * Math.sin(angle), y: g.y + g.height / 2 - sx * g.width / 2 * Math.sin(angle) - sy * g.height / 2 * Math.cos(angle) });
    expect(anchor(next).x).toBeCloseTo(anchor(start).x, 8); expect(anchor(next).y).toBeCloseTo(anchor(start).y, 8);
    const box = bounds([{ geometry: next }]); expect(box.width).toBeGreaterThanOrEqual(120); expect(box.height).toBeGreaterThanOrEqual(80);
  }
});

it('reverses a saved deletion and reverses that undo without reusing an identity', () => {
  let board = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('note') }] }, actor.id);
  board = applyRequest(board, { id: 'delete', commands: [{ type: 'delete', objectId: 'note', expected: 1, incarnation: 1 }] }, actor.id);
  const undone = applyRequest(board, { id: 'undo', commands: [], revert: 2 }, actor.id);
  expect(undone.objects.map(o => o.id)).toEqual(['note']); expect(undone.order).toEqual(['note']);
  expect(undone.tombstones['note']).toBeUndefined();
  const redone = applyRequest(undone, { id: 'redo', commands: [], revert: 3 }, actor.id);
  expect(redone.objects).toHaveLength(0); expect(redone.tombstones['note']).toBe(4);
  expect(parseBoard(serializeBoard(redone))).toEqual(redone);
  expect(() => applyRequest(undone, { id: 'stale', commands: [], revert: 2 }, actor.id)).toThrow();
});

it('rejects undo after another participant changes the board', () => {
  const initial = fresh(); initial.participants['other'] = { id: 'other', name: 'Other', kind: 'human' };
  const created = applyRequest(initial, { id: 'mine', commands: [{ type: 'create', object: object('mine') }] }, actor.id);
  const shared = applyRequest(created, { id: 'theirs', commands: [{ type: 'create', object: object('theirs') }] }, 'other');
  expect(() => applyRequest(shared, { id: 'stale-undo', commands: [], revert: created.revision }, actor.id)).toThrow('board changed');
  expect(() => applyRequest(shared, { id: 'other-undo', commands: [], revert: shared.revision }, actor.id)).toThrow('cannot be undone');
  expect(shared.objects.map(o => o.id)).toEqual(['mine', 'theirs']);
});

it('undoes and redoes a saved field change', () => {
  const created = applyRequest(fresh(), { id: 'create-field', commands: [{ type: 'create', object: object('note') }] }, actor.id);
  const note = must(created.objects[0], 'created.objects[0]');
  const edited = applyRequest(created, { id: 'edit-field', commands: [{ type: 'set', objectId: note.id, field: 'text', value: 'New text', expected: note.versions.text, incarnation: note.incarnation }] }, actor.id);
  const undone = applyRequest(edited, { id: 'undo-field', commands: [], revert: edited.revision }, actor.id);
  expect(must(undone.objects[0], 'undone.objects[0]').content.text).toBe(note.content.text);
  const redone = applyRequest(undone, { id: 'redo-field', commands: [], revert: undone.revision }, actor.id);
  expect(must(redone.objects[0], 'redone.objects[0]').content.text).toBe('New text');
});

it('undoes multiple successive edits in reverse order and redoes them', () => {
  const one = applyRequest(fresh(), { id: 'first', commands: [{ type: 'create', object: object('a') }] }, actor.id);
  const two = applyRequest(one, { id: 'second', commands: [{ type: 'create', object: object('b') }] }, actor.id);
  const undoTwo = applyRequest(two, { id: 'undo-second', commands: [], revert: two.revision, expectedRevision: two.revision }, actor.id);
  const undoOne = applyRequest(undoTwo, { id: 'undo-first', commands: [], revert: one.revision, expectedRevision: undoTwo.revision }, actor.id);
  expect(undoOne.objects).toHaveLength(0);
  const redoOne = applyRequest(undoOne, { id: 'redo-first', commands: [], revert: undoOne.revision, expectedRevision: undoOne.revision }, actor.id);
  const redoTwo = applyRequest(redoOne, { id: 'redo-second', commands: [], revert: undoTwo.revision, expectedRevision: redoOne.revision }, actor.id);
  expect(redoTwo.order).toEqual(['a', 'b']);
});

it('rejects a stale parent change after restoring a legacy object', () => {
  let board = applyRequest(fresh(), { id: 'legacy-create', commands: [{ type: 'create', object: object('legacy') }] }, actor.id);
  delete must(board.objects[0], 'board.objects[0]').versions.parent;
  const stale = { type: 'set' as const, objectId: 'legacy', field: 'parent' as const, value: null, expected: must(board.objects[0], 'board.objects[0]').incarnation, incarnation: must(board.objects[0], 'board.objects[0]').incarnation };
  board = applyRequest(board, { id: 'legacy-delete', commands: [{ type: 'delete', objectId: 'legacy', expected: must(board.objects[0], 'board.objects[0]').revision, incarnation: must(board.objects[0], 'board.objects[0]').incarnation }] }, actor.id);
  board = applyRequest(board, { id: 'legacy-restore', commands: [], revert: board.revision }, actor.id);
  expect(() => applyRequest(board, { id: 'stale-parent', commands: [stale] }, actor.id)).toThrow('newer');
});

it('undoes an image while keeping its registered asset for redo', () => {
  const asset = { id: 'b'.repeat(64), mediaType: 'image/png', size: 12, name: 'image.png' };
  const image = { ...object('photo', 'image'), content: { text: 'image.png', assetId: asset.id } };
  const created = applyRequest(fresh(), { id: 'add-photo', commands: [{ type: 'asset', asset }, { type: 'create', object: image }] }, actor.id);
  const undone = applyRequest(created, { id: 'undo-photo', commands: [], revert: created.revision }, actor.id);
  expect(undone.objects).toHaveLength(0); expect(undone.assets[asset.id]).toBeDefined();
  const redone = applyRequest(undone, { id: 'redo-photo', commands: [], revert: undone.revision }, actor.id);
  expect(must(redone.objects[0], 'redone.objects[0]').content.assetId).toBe(asset.id);
});

it('names the object a rejected change was about', () => {
  const board = applyRequest(fresh(), { id: 'create', commands: [{ type: 'create', object: object('a') }, { type: 'create', object: object('b') }] }, actor.id);
  const [, b] = board.objects;
  const stale = { type: 'set' as const, objectId: 'b', field: 'text' as const, value: 'Late', expected: must(b, 'b').versions.text - 1, incarnation: must(b, 'b').incarnation };
  expect(() => applyRequest(board, { id: 'stale', commands: [stale] }, actor.id)).toThrow(expect.objectContaining({ status: 409, id: 'b' }));
  const cycle = { type: 'set' as const, objectId: 'b', field: 'parent' as const, value: 'b', expected: must(must(b, 'b').versions.parent, 'parent version'), incarnation: must(b, 'b').incarnation };
  expect(() => applyRequest(board, { id: 'cycle', commands: [cycle] }, actor.id)).toThrow(expect.objectContaining({ id: 'b' }));
});
