import { expect, it } from 'vitest';
import {
  applyRequest, assetPath, canonicalJson, canvasGeometry, CONNECTOR_PAINT_PATTERN, containersBehind, FULL_IMAGE, titleVersion,
  hasReaction, isDocumentType, isFillTransparency, isImageType, isStrokePattern, isStrokeWidth, isTextAlignment,
  isTextOpacity, isTextSize, isTextStyle, matchingAsset, objectName, objectTypeName, PAINT_PATTERN, referencedObject,
  setLocal, shapeKind, subtree, valueAt, type BoardObject, type Message,
} from '../src/domain/board';
import { create, diagram, room, save, time } from './board-fixtures';
import { must, object } from './helpers';

it.each([
  ['stroke width', isStrokeWidth, 1, 32],
  ['text size', isTextSize, 8, 96],
  ['text opacity', isTextOpacity, 0, 100],
  ['fill transparency', isFillTransparency, 0, 100],
] as const)('limits %s to whole numbers including both endpoints', (_, accepts, min, max) => {
  expect(accepts(min)).toBe(true);
  expect(accepts(max)).toBe(true);
  for (const invalid of [min - 1, max + 1, min + 0.5, String(max), null, NaN]) expect(accepts(invalid)).toBe(false);
});

it('supports the saved text styles, alignments and pen patterns without accepting unrelated choices', () => {
  for (const style of ['default', 'regular', 'bold', 'italic', 'bold-italic']) expect(isTextStyle(style)).toBe(true);
  for (const align of ['left', 'center', 'right', 'justify']) expect(isTextAlignment(align)).toBe(true);
  for (const pattern of ['solid', 'dashed', 'dotted']) expect(isStrokePattern(pattern)).toBe(true);
  expect(isTextStyle('left')).toBe(false);
  expect(isTextAlignment('italic')).toBe(false);
  expect(isStrokePattern('dot')).toBe(false);
});

it('allows full hex paints and reserves transparent paint for objects', () => {
  for (const paint of [PAINT_PATTERN, CONNECTOR_PAINT_PATTERN]) {
    expect(paint.test('#aa22FF')).toBe(true);
    for (const color of ['#fff', '#00000000', 'x#abcdef', '#abcdef!', '#gggggg']) expect(paint.test(color)).toBe(false);
  }
  expect(PAINT_PATTERN.test('transparent')).toBe(true);
  expect(CONNECTOR_PAINT_PATTERN.test('transparent')).toBe(false);
});

it('gives each object type its own label and falls back for future types', () => {
  expect(['note', 'text', 'shape', 'image', 'document', 'group', 'section', 'stroke', 'sticker', 'future', 'toString'].map(objectTypeName))
    .toEqual(['Note', 'Text', 'Shape', 'Image', 'Document', 'Group', 'Section', 'Pen stroke', 'Sticker', 'Object', 'Object']);
});

it('reads the first nonempty line, collapses whitespace and shortens only names longer than forty characters', () => {
  const board = diagram(), note = must(board.objects[1], 'note');
  const name = (text: string) => objectName(board, { ...note, content: { text } });
  expect(name('  \n  One  \t two   \u2028Next line')).toBe('One two');
  expect(name('a'.repeat(40))).toBe('a'.repeat(40));
  expect(name('b'.repeat(41))).toBe('b'.repeat(39) + '…');
  expect(objectName(board, { ...note, name: 'Custom' })).toBe('Custom');
  expect(name('   ')).toBe('Note 2');
});

it('falls back to the original creation order for older objects, including since-deleted ones', () => {
  const original = diagram(), note = must(original.objects[1], 'note');
  const legacy = { ...note, content: { text: '' } };
  delete legacy.nameNumber;
  const board = { ...original, objects: [legacy], history: original.history };
  expect(objectName(board, legacy)).toBe('Note 2');
  expect(objectName({ ...board, history: [] }, legacy)).toBe('Note 1');
  const shape = { ...legacy, type: 'shape' as const, content: { text: '', shape: 'horizontal-cylinder' }, nameNumber: 8 };
  expect(objectName(board, shape)).toBe('Horizontal cylinder 8');
  expect(shapeKind({ content: { text: '', shape: 'future' } })).toBe('rounded');
});

it('reserves legacy numbers across deletions, including earlier names above the object count', () => {
  const board = save(room(), [create(object('old'))]);
  const old = must(board.objects[0], 'old');
  old.nameNumber = 20;
  expect(save(board, [create(object('new'))]).objects[1]?.nameNumber).toBe(21);
  const creation = must(board.history[0]?.effects[0], 'original creation');
  creation.after.value = { ...old };
  const removed = save(board, [{ type: 'delete', objectId: 'old', expected: 1, incarnation: 1 }]);
  expect(save(removed, [create(object('new'))]).objects[0]?.nameNumber).toBe(21);
});

it('resolves references to the live object or its latest removed version, never a field change', () => {
  const initial = save(room(), [create(object('first')), create(object('ref'))]);
  const removed = save(initial, [{ type: 'delete', objectId: 'ref', expected: 1, incarnation: 1 }]);
  const restored = applyRequest(removed, { id: 'restore', commands: [], revert: 2 }, 'host');
  const edited = save(restored, [{ type: 'set', objectId: 'ref', field: 'name', value: 'Latest', expected: 3, incarnation: 1 }]);
  expect(referencedObject(edited, 'ref')).toEqual(edited.objects[1]);
  expect(referencedObject({ ...edited, objects: [] }, 'ref')).toEqual(initial.objects[1]);
  const gone = save(edited, [{ type: 'delete', objectId: 'ref', expected: 4, incarnation: 1 }]);
  expect(referencedObject(gone, 'ref')).toMatchObject({ id: 'ref', name: 'Latest', revision: 4 });
  expect(referencedObject(gone, 'unknown')).toBeUndefined();
});

it('places nested objects after their parents, preserving siblings and unrelated objects', () => {
  const board = save(room(), [
    create(object('section', 'section')), create({ ...object('group', 'group'), parent: 'section' }),
    create({ ...object('a'), parent: 'group' }), create({ ...object('b'), parent: 'group' }), create(object('other')),
  ]);
  expect(subtree(board, 'section')).toEqual(['section', 'group', 'a', 'b']);
  expect(containersBehind(board, ['b', 'a', 'other', 'group', 'section'])).toEqual(['other', 'section', 'group', 'b', 'a']);
  expect(containersBehind(board, ['section', 'group', 'a', 'other', 'b'])).toEqual(['section', 'group', 'a', 'other', 'b']);
  expect(containersBehind(board, ['a', 'b'])).toEqual(['a', 'b']);
  expect(containersBehind(board, ['a', 'group', 'group'])).toEqual(['group', 'a', 'group']);
  expect(canvasGeometry(board, 'b')).toEqual({ x: 300, y: 300, width: 240, height: 180, rotation: 0 });
  expect(canvasGeometry({ ...board, objects: board.objects.slice(1) }, 'b')).toMatchObject({ x: 200, y: 200 });
});

it('reads missing optional content as its legacy default and keeps explicit field values separate', () => {
  const base = must(diagram().objects[1], 'note');
  expect(FULL_IMAGE).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  const fields = { name: '', parent: null, crop: null, shape: 'rounded', images: {} };
  for (const field of Object.keys(fields) as (keyof typeof fields)[]) expect(valueAt(base, field)).toEqual(fields[field]);
  const values = { text: 'Body', shape: 'pill', crop: { x: 0.1 }, assetId: 'file', images: { 'a.png': 'asset' } };
  let changed: BoardObject = base;
  for (const field of Object.keys(values) as (keyof typeof values)[]) {
    changed = setLocal(changed, field, values[field]);
    expect(valueAt(changed, field)).toEqual(values[field]);
  }
  expect(changed.content).toEqual(values);
  expect(base.content).toEqual({ text: 'Original · 日本語' });
});

it('canonicalizes nested object keys while keeping array order for receipts', () => {
  expect(canonicalJson({ z: null, a: [{ second: 2, first: 1 }, false, 0] })).toBe('{"a":[{"first":1,"second":2},false,0],"z":null}');
});

it('looks up a reaction by both emoji and participant', () => {
  const m: Message = { id: 'm', text: 'Thanks', mentions: [], createdAt: time, authorId: 'host' };
  expect(hasReaction(m, '👍', 'host')).toBe(false);
  m.reactions = [{ emoji: '👍', participantIds: ['guest'] }, { emoji: '❤️', participantIds: ['host'] }];
  expect(hasReaction(m, '❤️', 'host')).toBe(true);
  expect(hasReaction(m, '👍', 'host')).toBe(false);
});

it.each([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'], ['image/svg+xml', 'svg'],
  ['text/markdown', 'md'], ['text/html', 'html'],
])('maps %s to a portable asset path', (mediaType, extension) => {
  expect(assetPath({ id: 'asset', mediaType })).toBe(`assets/asset.${extension}`);
  expect(isImageType(mediaType)).toBe(!['html', 'md'].includes(extension));
  expect(isDocumentType(mediaType)).toBe(['html', 'md'].includes(extension));
});

it('uses the registered filename for images and documents only, with content as a fallback', () => {
  const id = 'a'.repeat(64), asset = { id, mediaType: 'image/png', name: ' Intro   slide.png ', size: 2 };
  const board = save(room(), [{ type: 'asset', asset }, create(object('a'))]);
  const base = must(board.objects[0], 'note'), content = { text: 'Caption', assetId: id };
  expect(objectName(board, { ...base, type: 'image', content })).toBe('Intro slide.png');
  expect(objectName(board, { ...base, content })).toBe('Caption');
  expect(objectName(board, { ...base, type: 'document', content: { text: 'Draft' } })).toBe('Draft');
  expect(isImageType('image/bmp')).toBe(false);
  expect(isDocumentType('text/plain')).toBe(false);
  expect(matchingAsset(board.assets, asset)).toBe(board.assets[id]);
  expect(() => matchingAsset(board.assets, { ...asset, mediaType: 'image/jpeg' })).toThrow(expect.objectContaining({
    status: 400, message: 'These bytes are already on the board as a different file type.',
  }));
});

it('numbers unversioned objects after historical creations, ignoring removals with no recorded creation', () => {
  const first = save(room(), [create(object('a')), create(object('b'))]);
  const second = save(first, [{ type: 'delete', objectId: 'a', expected: 1, incarnation: 1 }]);
  const item = must(second.objects[0], 'legacy note');
  item.content.text = '';
  delete item.nameNumber;
  expect(objectName(second, item)).toBe('Note 2');
  const legacy = { ...second, history: second.history.slice(1) };
  expect(objectName(legacy, item)).toBe('Note 1');
  const third = save(second, [create(object('c'))]);
  const newest = must(third.objects[1], 'third note');
  delete newest.nameNumber;
  newest.content.text = '';
  expect(objectName({ ...third, objects: [newest] }, newest)).toBe('Note 3');
});

it('stamps only the fields belonging to each kind of board object', () => {
  const file = { id: 'b'.repeat(64), mediaType: 'text/markdown', name: 'map.md', size: 1 };
  const image = { id: 'a'.repeat(64), mediaType: 'image/png', name: 'map.png', size: 1 };
  const board = save(room(), [
    { type: 'asset', asset: file }, { type: 'asset', asset: image },
    create(object('note')), create(object('shape', 'shape')),
    create({ ...object('image', 'image'), content: { text: 'Art', assetId: image.id } }),
    create({ ...object('doc', 'document'), content: { text: '', assetId: file.id, images: {} } }),
  ]);
  const common = { name: 1, text: 1, geometry: 1, style: 1, parent: 1 };
  expect(board.objects.map(o => o.versions)).toEqual([
    common, { ...common, shape: 1 }, { ...common, assetId: 1, crop: 1 }, { ...common, assetId: 1, images: 1 },
  ]);
  expect(objectName(board, must(board.objects[3], 'document'))).toBe('map.md');
  expect(() => save(board, [{ type: 'set', objectId: 'doc', field: 'assetId', expected: 0, incarnation: 1, value: file.id }]))
    .toThrow('This document has newer changes. Copy your draft before reloading.');
  expect(() => save(board, [{ type: 'asset', asset: { ...file, mediaType: 'text/plain' } }]))
    .toThrow('Add PNG, JPEG, GIF, WebP or SVG images, or Markdown or HTML documents, up to 25 MB.');
});

it('finds a title change in a batch even after later unrelated saves', () => {
  const titled = save(room(), [create(object('one')), { type: 'set-title', title: 'New', expected: 0 }]);
  expect(titleVersion(save(titled, [create(object('two'))]))).toBe(1);
});
