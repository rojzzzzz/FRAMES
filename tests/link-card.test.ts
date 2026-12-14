import { expect, it } from 'vitest';
import { BoardError, isNewObject, type NewObject } from '../src/domain/board';
import { linkHost, linkKind, parseLinkUrl } from '../src/domain/link';
import { createObject } from '../src/domain/object-defaults';
import { create, room, save } from './board-fixtures';

const card = (patch: Partial<NewObject['content']> = {}): NewObject => ({
  ...createObject('card', 'link', { text: 'Roadmap' }), content: { text: 'Roadmap', url: 'https://example.com/roadmap', preview: { status: 'ready', site: 'example.com' }, ...patch },
});

it.each([
  ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
  ['  http://example.com  ', 'http://example.com/'],
  ['example.com/roadmap', 'https://example.com/roadmap'],
])('reads %j as the address %j', (typed, address) => {
  expect(parseLinkUrl(typed)).toBe(address);
});

it.each(['', '   ', 'hello', 'two words.com', 'javascript:alert(1)', 'ftp://example.com/file', 'file:///C:/secret.txt', 'https://exa mple.com', 'https://user:secret@example.com/', 'https://user@example.com/', 'https://example.com\nhttps://other.com', `https://example.com/${'a'.repeat(2100)}`])(
  'does not take %j for a link', typed => { expect(parseLinkUrl(typed)).toBeUndefined(); });

it('names the host without a leading www', () => {
  expect(linkHost('https://www.figma.com/design/abc')).toBe('figma.com');
  expect(linkHost('http://intranet.acme.local/wiki')).toBe('intranet.acme.local');
});

it.each([
  ['https://docs.google.com/document/d/1Qx/edit', 'Google Doc'],
  ['https://docs.google.com/spreadsheets/d/1Qx/edit', 'Google Sheet'],
  ['https://docs.google.com/presentation/d/1Qx/edit', 'Google Slides'],
  ['https://docs.google.com/forms/d/1Qx/edit', 'Google Form'],
  ['https://drive.google.com/file/d/1Qx/view', 'Google Drive file'],
  ['https://www.figma.com/design/abc/Onboarding', 'Figma file'],
  ['https://www.notion.so/Roadmap-123', 'Notion page'],
])('recognises %s as a %s', (address, label) => { expect(linkKind(address)?.label).toBe(label); });

it('recognises nothing from an ordinary address', () => { expect(linkKind('https://example.com/roadmap')).toBeUndefined(); });

it('accepts a link card with its address and saved preview', () => {
  expect(isNewObject(card())).toBe(true);
  expect(isNewObject(card({ preview: { status: 'sign-in', site: 'docs.google.com' } }))).toBe(true);
  expect(isNewObject(card({ preview: { status: 'ready', site: 'example.com', description: 'Q3 plan', image: 'a'.repeat(64), icon: 'b'.repeat(64) } }))).toBe(true);
});

it.each([
  ['no address', { url: undefined }], ['a script address', { url: 'javascript:alert(1)' }], ['a text address', { url: 'not a link' }],
  ['no preview', { preview: undefined }], ['an unknown status', { preview: { status: 'loading', site: 'example.com' } }],
  ['no site', { preview: { status: 'ready' } }], ['an image that is not a file hash', { preview: { status: 'ready', site: 'example.com', image: 'logo.png' } }],
  ['a description that is not text', { preview: { status: 'ready', site: 'example.com', description: 4 } }],
])('rejects a link card with %s', (_, patch) => { expect(isNewObject(card(patch as never))).toBe(false); });

it('keeps an address off any other kind of object', () => {
  expect(isNewObject({ ...card(), type: 'note' })).toBe(false);
});

it('refuses a link card whose image is not registered on the board', () => {
  const board = room();
  expect(() => save(board, [create(card({ preview: { status: 'ready', site: 'example.com', image: 'a'.repeat(64) } }))])).toThrow(BoardError);
  expect(save(board, [create(card())]).objects[0]?.content['url']).toBe('https://example.com/roadmap');
});

it('refreshes a saved preview and its title as two field writes', () => {
  const board = save(room(), [create(card())]), saved = board.objects[0]!;
  const next = save(board, [
    { type: 'set', objectId: 'card', field: 'text', value: 'Roadmap 2027', expected: saved.versions.text, incarnation: saved.incarnation },
    { type: 'set', objectId: 'card', field: 'preview', value: { status: 'ready', site: 'example.com', description: 'New' }, expected: saved.incarnation, incarnation: saved.incarnation },
  ]);
  expect(next.objects[0]?.content).toMatchObject({ text: 'Roadmap 2027', preview: { description: 'New' } });
});

it('refuses a refreshed preview that is not valid and an address change to a script', () => {
  const board = save(room(), [create(card())]), saved = board.objects[0]!;
  const set = (field: 'preview' | 'url', value: unknown) => () => save(board, [{ type: 'set', objectId: 'card', field, value, expected: saved.incarnation, incarnation: saved.incarnation }]);
  expect(set('preview', { status: 'broken', site: 'x' })).toThrow(BoardError);
  expect(set('url', 'javascript:alert(1)')).toThrow(BoardError);
});
