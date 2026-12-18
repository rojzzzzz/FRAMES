import { expect, it, vi } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, type ChangeRequest } from '../src/domain/board';
import { droppedLinkUrl, pastedLinkUrl } from '../src/domain/link';
import { must } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const cover = { id: 'a'.repeat(64), mediaType: 'image/png', size: 70, name: 'preview' };

function open() {
  let authority = createBoard('Project', actor); const requests: ChangeRequest[] = [];
  const editor = new Editor(authority, async request => { requests.push(clone(request)); authority = applyRequest(authority, request, actor.id); return clone(authority); });
  return { editor, requests, saved: () => authority };
}

it('registers new link pictures on the next tick, without waiting for the typing delay', async () => {
  vi.useFakeTimers();
  const { editor, saved } = open();
  try {
    const id = editor.addLink('https://example.com/', { text: 'Plan', status: 'ready', site: 'example.com', image: cover }, { x: 0, y: 0 });
    expect(editor.hasSavedAsset(cover.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.hasSavedAsset(cover.id)).toBe(true);
    expect(Object.keys(saved().assets)).toEqual([cover.id]);
    editor.refreshLink(id, { text: 'Plan', status: 'ready', site: 'example.com', icon: { ...cover, id: 'b'.repeat(64) } });
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(saved().assets)).toHaveLength(2);
  } finally { editor.dispose(); vi.useRealTimers(); }
});

it('saves a new link card with its address, title, preview and the preview picture in one change', async () => {
  const { editor, saved } = open();
  try {
    const id = editor.addLink('https://example.com/roadmap', { text: 'Q3 roadmap', status: 'ready', site: 'example.com', description: 'What ships.', image: cover }, { x: 10, y: 20 });
    await editor.save();
    const card = must(saved().objects.find(o => o.id === id), 'the link card');
    expect(card).toMatchObject({ type: 'link', geometry: { x: 10, y: 20, width: 240, height: 264 }, content: { text: 'Q3 roadmap', url: 'https://example.com/roadmap',
      preview: { status: 'ready', site: 'example.com', description: 'What ships.', image: cover.id } } });
    expect(Object.keys(saved().assets)).toEqual([cover.id]);
  } finally { editor.dispose(); }
});

it('refreshes a link card with a newer preview, keeping its place', async () => {
  const { editor, saved } = open();
  try {
    const id = editor.addLink('https://example.com/roadmap', { text: 'example.com', status: 'unavailable', site: 'example.com' }, { x: 10, y: 20 });
    await editor.save();
    editor.refreshLink(id, { text: 'Q3 roadmap', status: 'ready', site: 'example.com', image: cover });
    await editor.save();
    const card = must(saved().objects.find(o => o.id === id), 'the link card');
    expect(card.content).toMatchObject({ text: 'Q3 roadmap', preview: { status: 'ready', site: 'example.com', image: cover.id } });
    expect(card.geometry).toMatchObject({ x: 10, y: 20 });
  } finally { editor.dispose(); }
});

it.each([
  ['an address', 'https://example.com/a?b=1', 'https://example.com/a?b=1'],
  ['an address with spaces around it', '  https://example.com/a \n', 'https://example.com/a'],
])('takes %s pasted as a link', (_, pasted, address) => { expect(pastedLinkUrl(pasted)).toBe(address); });

it.each(['example.com/roadmap', 'Mr.Smith said hello', 'see https://example.com for more', 'https://example.com\nhttps://other.com', 'ftp://example.com/a', ''])(
  'leaves %j pasted as text', pasted => { expect(pastedLinkUrl(pasted)).toBeUndefined(); });

it('takes the first address of a dropped list, ignoring comments', () => {
  expect(droppedLinkUrl('# a comment\r\nhttps://example.com/a\r\nhttps://other.com\r\n', '')).toBe('https://example.com/a');
  expect(droppedLinkUrl('', 'https://example.com/b')).toBe('https://example.com/b');
  expect(droppedLinkUrl('', 'just some words')).toBeUndefined();
});
