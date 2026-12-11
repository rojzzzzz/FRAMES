import { describe, expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const apply = (board: Board, ...commands: Command[]) => applyRequest(board, { id: crypto.randomUUID(), commands }, actor.id);
const md = 'a'.repeat(64), png = 'b'.repeat(64);
const markdown = { id: md, mediaType: 'text/markdown', size: 120, name: 'C:\\research\\findings.md' };
const figure = { id: png, mediaType: 'image/png', size: 68, name: 'figure.png' };
const document = (content: Record<string, unknown> = {}) =>
  ({ ...object('report', 'document'), content: { text: 'findings.md', assetId: md, images: { 'img/figure.png': png }, ...content } });
const withAssets = () => apply(createBoard('Research', actor), { type: 'asset', asset: markdown }, { type: 'asset', asset: figure });

describe('Markdown documents', () => {
  it('keep their source file, images, layout, attribution and extension data after reopening', () => {
    const saved = apply(withAssets(), { type: 'create', object: { ...document(), ...{ future: { pinned: true } } } });
    const board = parseBoard(serializeBoard(saved));
    expect(board.assets[md]).toMatchObject({ mediaType: 'text/markdown', name: 'findings.md', path: `assets/${md}.md` });
    expect(board.objects[0]).toMatchObject({
      id: 'report', type: 'document', future: { pinned: true },
      content: { text: 'findings.md', assetId: md, images: { 'img/figure.png': png } },
      geometry: { x: 100, y: 100, width: 240, height: 180 },
      provenance: { createdBy: actor.id, updatedBy: actor.id },
    });
  });
  it('must use a Markdown file and images registered on this board', () => {
    expect(() => apply(createBoard('Research', actor), { type: 'create', object: document() })).toThrow('document');
    expect(() => apply(withAssets(), { type: 'create', object: document({ assetId: png }) })).toThrow('document');
    expect(() => apply(withAssets(), { type: 'create', object: document({ images: { 'a.png': 'c'.repeat(64) } }) })).toThrow('document');
    expect(() => apply(withAssets(), { type: 'create', object: document({ images: { 'notes.md': md } }) })).toThrow('document');
    expect(() => apply(withAssets(), { type: 'create', object: document({ images: ['a.png'] }) })).toThrow('document');
  });
  it('can have images attached after being added, which survive reopening', () => {
    const added = apply(withAssets(), { type: 'create', object: document({ images: {} }) });
    const created = must(added.objects[0], 'added.objects[0]');
    const attached = apply(added, { type: 'set', objectId: 'report', field: 'images', value: { 'img/figure.png': png }, expected: must(created.versions.images, 'created.versions.images'), incarnation: created.incarnation });
    const reopened = must(parseBoard(serializeBoard(attached)).objects[0], 'parseBoard(serializeBoard(attached)).objects[0]');
    expect(reopened.content).toEqual({ text: 'findings.md', assetId: md, images: { 'img/figure.png': png } });
    expect(reopened.versions.images).toBe(attached.revision);
    expect(() => apply(attached, { type: 'set', objectId: 'report', field: 'images', value: {}, expected: must(created.versions.images, 'created.versions.images'), incarnation: created.incarnation })).toThrow('newer changes');
  });
  it('only take attached images registered on this board', () => {
    const added = apply(withAssets(), { type: 'create', object: document({ images: {} }) }), created = must(added.objects[0], 'added.objects[0]');
    const attach = (value: unknown) => () => apply(added, { type: 'set', objectId: 'report', field: 'images', value, expected: must(created.versions.images, 'created.versions.images'), incarnation: created.incarnation });
    expect(attach({ 'a.png': 'c'.repeat(64) })).toThrow('document');
    expect(attach({ 'notes.md': md })).toThrow('document');
    expect(attach(['a.png'])).toThrow('document');
    const withNote = apply(withAssets(), { type: 'create', object: object('note') }), note = must(withNote.objects[0], 'withNote.objects[0]');
    expect(() => apply(withNote, { type: 'set', objectId: note.id, field: 'images', value: {}, expected: note.incarnation, incarnation: note.incarnation })).toThrow('document');
  });
  it('cannot be shown as an image', () => {
    expect(() => apply(withAssets(), { type: 'create', object: { ...object('picture', 'image'), content: { text: '', assetId: md } } })).toThrow('image');
  });
});
