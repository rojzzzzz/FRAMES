import { expect, it } from 'vitest';
import { isNewConnection, isNewObject, type Command } from '../src/domain/board';
import { create, diagram, link, room, save } from './board-fixtures';
import { object } from './helpers';

it('checks all required object sections while allowing future types and optional names and parents', () => {
  const note = object('note');
  expect(isNewObject(note)).toBe(true);
  expect(isNewObject({ ...note, name: '', parent: null })).toBe(true);
  expect(isNewObject({ ...note, type: 'x'.repeat(80), name: 'n'.repeat(120), nameNumber: 1, parent: 'group' })).toBe(true);
  expect(isNewObject({ ...note, content: { text: 'a'.repeat(200_000) } })).toBe(true);
  expect(isNewObject(null)).toBe(false);
  for (const invalid of [
    { name: null }, { name: ' leading' }, { name: 'trailing ' }, { name: 'two\nlines' }, { name: 'n'.repeat(121) },
    { nameNumber: 0 }, { nameNumber: -1 }, { nameNumber: 0.5 }, { id: 'bad id' }, { type: null }, { type: '' },
    { type: 'x'.repeat(81) }, { content: null }, { content: { text: ['a'] } }, { content: { text: 'a'.repeat(200_001) } },
    { content: { text: '', crop: null } }, { parent: '' }, { geometry: null }, { style: null },
  ]) expect(isNewObject({ ...note, ...invalid })).toBe(false);
});

it('bounds position independently on both axes, dimensions inclusively, and rotation below 360°', () => {
  const note = object('note');
  const valid = (patch: object) => isNewObject({ ...note, geometry: { ...note.geometry, ...patch } });
  expect(valid({ x: -10_000_000, y: 10_000_000, width: 64, height: 48, rotation: 0 })).toBe(true);
  expect(valid({ x: 10_000_000, y: -10_000_000, width: 8192, height: 8192, rotation: 359.9 })).toBe(true);
  for (const patch of [
    { x: -10_000_001 }, { y: -10_000_001 }, { x: 10_000_001 }, { y: 10_000_001 },
    { height: 47 }, { height: 8193 }, { width: 63 }, { width: 8193 }, { rotation: -1 }, { rotation: 360 },
    { x: '0' }, { y: null }, { height: '50' }, { width: '125' }, { rotation: '45' }, { x: NaN }, { y: Infinity },
  ]) expect(valid(patch)).toBe(false);
});

it('requires all three paint fields to be strings with a supported paint', () => {
  const note = object('note');
  for (const key of ['fill', 'stroke', 'color']) {
    for (const bad of ['red', ['#ffffff'], undefined]) expect(isNewObject({ ...note, style: { ...note.style, [key]: bad } })).toBe(false);
  }
});

it('allows a cleared crop or a positive crop inside the image, with a billionth of rounding tolerance', () => {
  const image = object('image', 'image'), full = { x: 0, y: 0, width: 1, height: 1 };
  const valid = (crop: unknown) => isNewObject({ ...image, content: { text: 'Picture', crop } });
  expect(valid(null)).toBe(true);
  expect(valid(full)).toBe(true);
  expect(valid({ ...full, width: 1.000000001, height: 1.000000001 })).toBe(true);
  expect(valid([])).toBe(false);
  for (const patch of [
    { x: -0.1 }, { y: -0.1 }, { x: 0.1 }, { y: 0.1 }, { width: 0 }, { height: 0 },
    { x: null }, { y: '0' }, { width: '0.1' }, { height: NaN }, { height: Infinity },
  ]) expect(valid({ ...full, ...patch })).toBe(false);
});

it('requires 2 to 8192 normalized coordinate pairs for a stroke', () => {
  const stroke = object('line', 'stroke');
  const valid = (points: unknown) => isNewObject({ ...stroke, content: { text: '', points } });
  expect(valid([[0, 1], [1, 0]])).toBe(true);
  expect(valid(Array(8192).fill([0.5, 0.5]))).toBe(true);
  for (const points of [undefined, [[0, 0]], Array(8193).fill([0, 0]), [[0, 0], null], [[0, 0], [0]],
    [[0, 0], [0, 0, 1]], [[0, 0], [-1, 0]], [[0, 0], [0, 1.1]], [['0', 1], [0, 0]]]) {
    expect(valid(points)).toBe(false);
  }
});

it('requires two different connector endpoints, supported handles, a bounded label and an arrow style', () => {
  const ab = link();
  expect(isNewConnection(null)).toBe(false);
  expect(isNewConnection({ ...ab, label: 'a'.repeat(1000) })).toBe(true);
  expect(isNewConnection({ ...ab, ends: { source: { objectId: 'a', handle: 'top' }, target: { objectId: 'b', handle: 'bottom' } } })).toBe(true);
  for (const arrow of ['none', 'end', 'both']) expect(isNewConnection({ ...ab, style: { ...ab.style, arrow } })).toBe(true);
  for (const invalid of [
    { id: 'a b' }, { label: null }, { label: 'x'.repeat(1001) }, { ends: null }, { ends: link('aa', 'a', 'a').ends },
    { ends: { ...ab.ends, source: null } }, { ends: { ...ab.ends, target: null } },
    { ends: { ...ab.ends, source: { objectId: 'a', handle: 'center' } } },
    { ends: { ...ab.ends, target: { objectId: '', handle: 'left' } } },
    { style: null }, { style: { ...ab.style, arrow: 'start' } }, { style: { ...ab.style, stroke: 'transparent' } },
    { style: { ...ab.style, stroke: ['#ffffff'] } },
  ]) expect(isNewConnection({ ...ab, ...invalid })).toBe(false);
});

it('validates each optional style in a patch while allowing untouched fields to retain future values', () => {
  const base = diagram();
  const edit = (value: unknown): Command => ({ type: 'set', objectId: 'b', field: 'style', expected: 1, incarnation: 1, value });
  const styles = { textStyle: 'bold', textAlign: 'justify', textSize: 30, textOpacity: 20, strokePattern: 'solid', strokeWidth: 2, fillTransparency: 9 };
  const saved = save(base, [edit(styles)]);
  expect(saved.objects[1]?.style).toMatchObject(styles);
  for (const patch of [null, { color: '#112233', extra: 1 }, { fill: 'red' }, ...Object.keys(styles).map(k => ({ [k]: null }))]) {
    expect(() => save(base, [edit(patch)])).toThrow('Invalid object style.');
  }
  expect(save(base, [edit({ color: '#AA6633' })]).objects[1]?.style.color).toBe('#AA6633');
});

it('checks partial connector edits against the other endpoint and allows only keys for that field', () => {
  const base = diagram();
  const edit = (field: 'style' | 'ends' | 'label', value: unknown): Command =>
    ({ type: 'set-connection', connectionId: 'ab', field, expected: 1, incarnation: 1, value });
  for (const command of [
    edit('label', null), edit('label', 'x'.repeat(1001)), edit('ends', null), edit('ends', { arrow: 'end' }),
    edit('ends', { source: { objectId: 'b', handle: 'top' } }), edit('style', { arrow: 'end', source: null }), edit('style', { arrow: 'bad' }),
  ]) expect(() => save(base, [command])).toThrow('Invalid connector change.');
  const result = save(base, [edit('label', ''), edit('ends', link('ac', 'a', 'c').ends), edit('style', { arrow: 'both', stroke: '#aabbcc' })]);
  expect(result.connections[0]).toMatchObject({ label: '', ends: { target: { objectId: 'c' } }, style: { arrow: 'both', stroke: '#aabbcc' } });
});

it('refuses a missing crop value when changing an image, but accepts an explicit reset', () => {
  const asset = { id: 'b'.repeat(64), mediaType: 'image/png', name: 'image.png', size: 1 };
  const base = save(room(), [{ type: 'asset', asset }, create({ ...object('pic', 'image'), content: { assetId: asset.id, text: '' } })]);
  const crop = (value: unknown): Command => ({ type: 'set', objectId: 'pic', incarnation: 1, expected: 1, field: 'crop', value });
  expect(() => save(base, [crop(undefined)])).toThrow('Invalid image crop.');
  expect(save(base, [crop(null)]).objects[0]?.content.crop).toBeNull();
});

it('reports the 200,000 character text limit for creation and editing', () => {
  const long = 'x'.repeat(200_001);
  expect(save(room(), [create({ ...object('new'), content: { text: long.slice(1) } })]).objects[0]?.content.text).toHaveLength(200_000);
  const board = diagram();
  for (const command of [
    create({ ...object('new'), content: { text: long } }),
    { type: 'set', objectId: 'b', field: 'text', value: long, incarnation: 1, expected: 1 } as const,
  ]) expect(() => save(board, [command])).toThrow('Text exceeds the limit of 200,000 characters.');
  expect(save(board, [{ type: 'set', objectId: 'b', field: 'text', value: long.slice(1), incarnation: 1, expected: 1 }])
    .objects[1]?.content.text).toHaveLength(200_000);
});
