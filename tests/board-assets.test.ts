import { expect, it } from 'vitest';
import { parseBoard, portableName, unregisteredFile, type Command, type NewAsset } from '../src/domain/board';
import { create, link, room, save, time } from './board-fixtures';
import { must, object } from './helpers';

const photo = { id: 'a'.repeat(64), name: 'photo.png', mediaType: 'image/png', size: 1 };
const markdown = { id: 'b'.repeat(64), name: 'draft.md', mediaType: 'text/markdown', size: 0 };
const html = { id: 'c'.repeat(64), name: 'draft.html', mediaType: 'text/html', size: 0 };
const add = (asset: NewAsset): Command => ({ type: 'asset', asset });
const documentError = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';

it('accepts a zero-byte document, a one-byte image, and inclusive name and size limits', () => {
  const board = save(room(), [add(markdown), add(html), add({ ...photo, size: 25_000_000, name: 'x'.repeat(255) })]);
  expect(board.assets[photo.id]?.size).toBe(25_000_000);
  expect(board.assets[markdown.id]?.size).toBe(0);
  expect(board.assets[html.id]?.size).toBe(0);
});

it('rejects malformed uploads, mismatched paths and empty images before registration', () => {
  for (const asset of [
    null, { ...photo, id: [photo.id] }, { ...photo, id: 'abc' }, { ...photo, mediaType: 'constructor' }, { ...photo, size: 1.5 },
    { ...photo, size: 0 }, { ...markdown, size: -1 }, { ...photo, size: 25_000_001 }, { ...photo, name: ['name'] },
    { ...photo, name: 'x'.repeat(256) }, { ...photo, path: 'other.png' },
  ]) {
    expect(() => save(room(), [add(asset as NewAsset)]))
      .toThrow('Add PNG, JPEG, GIF, WebP or SVG images, or Markdown or HTML documents, up to 25 MB.');
  }
});

it('strips either kind of folder separator and retains extension metadata on the asset and its provenance', () => {
  expect(portableName('project/subdir/photo.png')).toBe('photo.png');
  expect(portableName('C:\\user\\photo.png')).toBe('photo.png');
  const path = `assets/${photo.id}.png`;
  const board = save(room(), [add({ ...photo, name: 'images/photo.png', path, provenance: { credit: 'Ana', createdBy: 'other' } })]);
  expect(board.assets[photo.id]).toEqual({ ...photo, path, provenance: { credit: 'Ana', createdBy: 'host', createdAt: time } });
  expect(board.history[0]?.effects[0]).toEqual({ target: 'asset', assetId: photo.id, beforeVersion: 0,
    before: { exists: false }, after: { exists: true, value: board.assets[photo.id] } });
  const again = save(board, [add({ ...photo, name: 'other.png' })]);
  expect(again.assets).toEqual(board.assets);
  expect(again.history.at(-1)?.effects).toEqual([]);
  expect(() => save(board, [add({ ...photo, mediaType: 'image/jpeg' })])).toThrow(expect.objectContaining({
    id: photo.id, status: 409, message: 'These bytes are already on the board as a different file type.',
  }));
});

it('checks the key, stored path, filename and creator of every saved asset', () => {
  const board = save(room(), [add(photo)]);
  const file = must(board.assets[photo.id], 'photo');
  const reject = (asset: unknown, key = photo.id) => {
    expect(() => parseBoard(JSON.stringify({ ...board, assets: { [key]: asset } }))).toThrow('Invalid file asset reference.');
  };
  reject(null);
  reject(file, 'other');
  for (const patch of [
    { path: undefined }, { path: 'wrong' }, { name: 'subdir/x' }, { name: 'folder\\x' }, { size: -1 },
    { provenance: null }, { provenance: { createdBy: ['host'], createdAt: time } }, { provenance: { createdBy: 'absent', createdAt: time } },
    { provenance: { createdBy: 'host', createdAt: 'yesterday' } },
  ]) reject({ ...file, ...patch });
});

it('checks registered sources by media type and every entry in a document image map', () => {
  const board = save(room(), [add(photo), add(markdown), add(html)]);
  const document = (assetId: unknown, images?: unknown) =>
    unregisteredFile(board, { type: 'document', content: { text: '', assetId, images } });
  const image = (assetId: unknown) => unregisteredFile(board, { type: 'image', content: { text: '', assetId } });
  expect(image(photo.id)).toBeUndefined();
  for (const bad of [undefined, [photo.id], html.id, 'missing', 'constructor']) expect(image(bad)).toBe('An image must use an image registered on this board.');
  expect(document(html.id)).toBeUndefined();
  expect(document(html.id, { pic: photo.id })).toBeUndefined();
  expect(document(markdown.id, { pic: photo.id })).toBeUndefined();
  for (const [source, images] of [
    [photo.id, {}], [undefined, {}], [markdown.id, undefined], [markdown.id, []], [html.id, null],
    [html.id, { pic: 'missing' }], [markdown.id, { pic: photo.id, bad: markdown.id }], [markdown.id, { path: [photo.id] }],
  ]) expect(document(source, images)).toBe(documentError);
});

it('accepts 500 document images and paths of 1000 characters, rejecting the next one', () => {
  const board = save(room(), [add(photo), add(markdown)]);
  const images = Object.fromEntries(Array.from({ length: 499 }, (_, i) => [i, photo.id]));
  images['p'.repeat(1000)] = photo.id;
  const check = (links: object) => unregisteredFile(board, { type: 'document', content: { text: '', assetId: markdown.id, images: links } });
  expect(check(images)).toBeUndefined();
  expect(check({ ...images, extra: photo.id })).toBe(documentError);
  expect(check({ ['p'.repeat(1001)]: photo.id })).toBe(documentError);
});

it('checks every file reference on change and again when reopening a board', () => {
  const image = { ...object('image', 'image'), content: { text: '', assetId: photo.id } };
  const base = save(room(), [create(object('note'))]);
  expect(() => save(base, [create(image)])).toThrow('An image must use an image registered on this board.');
  expect(() => save(base, [create(image), { type: 'connect', connection: link('link', 'image', 'missing') }]))
    .toThrow('An image must use an image registered on this board.');
  const board = save(base, [add(photo), create(image)]);
  expect(() => parseBoard(JSON.stringify({ ...board, assets: {} }))).toThrow('An image must use an image registered on this board.');
});

it('checks uploaded participant icons on load, including missing or oversize images', () => {
  const board = save(room(), [add(photo)]);
  const host = must(board.participants['host'], 'host');
  host.icon = `asset/${photo.id}`;
  expect(parseBoard(JSON.stringify(board))).toEqual(board);
  expect(() => parseBoard(JSON.stringify({ ...board, assets: {} }))).toThrow('Choose a PNG, JPEG or WebP image.');
  must(board.assets[photo.id], 'photo').size = 2_000_001;
  expect(() => parseBoard(JSON.stringify(board))).toThrow('Images can be up to 2 MB.');
});
