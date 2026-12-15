import { afterAll, expect, it, vi } from 'vitest';
import { callAgentTool } from '../src/server/agent';
import { agentBoardView } from '../src/server/agent-board-view';
import { ProjectStore } from '../src/server/store';
import { cleanup, must, project } from './helpers';

const folder = await project('Agent links ');
const store = await ProjectStore.open(folder);
afterAll(() => cleanup(folder));
let request = 0;
const call = (tool: string, args: Record<string, unknown>) => callAgentTool(store, 'Planner', { requestId: `link-${++request}`, tool, arguments: { basedOn: store.read().revision, ...args } });
const add = async (object: Record<string, unknown>) => (await call('add_objects', { objects: [{ x: 0, y: 0, ...object }] })).body as { created?: string[]; error?: { code: string; message: string } };
const saved = (id: string) => must(store.read().objects.find(item => item.id === id), id);

it('adds a link card from an address and a title, with no preview fetched', async () => {
  const fetched = vi.spyOn(globalThis, 'fetch');
  const created = await add({ type: 'link', url: 'https://example.com/pricing', text: 'Pricing page' });
  const card = saved(must(created.created?.[0], 'created id'));

  expect(card.type).toBe('link');
  expect(card.content).toEqual({ text: 'Pricing page', url: 'https://example.com/pricing', preview: { status: 'unavailable', site: 'example.com' } });
  expect(card.geometry).toMatchObject({ width: 240, height: 264 });
  expect(fetched).not.toHaveBeenCalled();
  expect(store.read().assets).toEqual({});
  fetched.mockRestore();
});

it('titles a link card with its site when the agent sends no title', async () => {
  const created = await add({ type: 'link', url: 'https://www.example.org/a?b=c' });
  expect(saved(must(created.created?.[0], 'created id')).content).toMatchObject({ text: 'example.org', preview: { site: 'example.org' } });
});

it.each([
  ['no address', { type: 'link' }, 'arguments/objects/0/url: send the web address of the link'],
  ['an address on another type', { type: 'note', url: 'https://example.com' }, 'arguments/objects/0/url: only a link has an address'],
  ['a script address', { type: 'link', url: 'javascript:alert(1)' }, 'arguments/objects/0/url: send a web address that starts with http:// or https://'],
  ['a file address', { type: 'link', url: 'file:///C:/secret.txt' }, 'arguments/objects/0/url: send a web address that starts with http:// or https://'],
  ['an address with a password', { type: 'link', url: 'https://me:secret@example.com/' }, 'arguments/objects/0/url: send a web address that starts with http:// or https://'],
  ['an address with spaces', { type: 'link', url: 'https://example.com/a b' }, 'arguments/objects/0/url: send a web address that starts with http:// or https://'],
  ['a bare host', { type: 'link', url: 'example.com' }, 'arguments/objects/0/url: send a web address that starts with http:// or https://'],
  ['a title over 200 characters', { type: 'link', url: 'https://example.com', text: 'x'.repeat(201) }, 'arguments/objects/0/text: a link title is at most 200 characters'],
] as const)('refuses a link card with %s', async (_name, object, message) => {
  const before = store.read().objects.length;
  expect((await add(object)).error).toMatchObject({ code: 'invalid_arguments', message });
  expect(store.read().objects).toHaveLength(before);
});

it('changes a link card title and keeps its address and preview', async () => {
  const id = must((await add({ type: 'link', url: 'https://example.com/doc', text: 'Old' })).created?.[0], 'created id');
  const before = saved(id).content;
  const result = await call('update_objects', { objects: [{ id, text: 'New title' }] });

  expect(result.status).toBe(200);
  expect(saved(id).content).toEqual({ ...before, text: 'New title' });
});

it('refuses to change a link card address or preview, in update_objects and in raw commands', async () => {
  const id = must((await add({ type: 'link', url: 'https://example.com/doc' })).created?.[0], 'created id');
  const card = saved(id);
  const expected = { expected: card.revision, incarnation: card.incarnation };

  expect((await call('update_objects', { objects: [{ id, url: 'https://evil.example/' }] })).body).toMatchObject({ error: { code: 'invalid_arguments', message: 'arguments/objects/0/url: remove this unknown argument' } });
  for (const [field, value] of [['url', 'https://evil.example/'], ['preview', { status: 'ready', site: 'example.com', image: 'a'.repeat(64) }]] as const) {
    const refused = await call('apply_changes', { commands: [{ type: 'set', objectId: id, field, value, ...expected }] });
    expect(refused.body).toMatchObject({ error: { code: 'invalid_arguments', message: 'arguments/commands/0: a link\'s address and preview are set by FRAMES; change its title with update_objects' } });
  }
  expect(saved(id).content).toEqual(card.content);
});

it('refuses to create a link card with raw commands, whose preview could claim a picture or a status', async () => {
  const before = store.read().objects.length;
  const object = { id: 'raw-link', type: 'link', parent: null, content: { text: 'Raw', url: 'https://example.com', preview: { status: 'ready', site: 'example.com', image: 'a'.repeat(64) } },
    geometry: { x: 0, y: 0, width: 240, height: 264, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } };
  const refused = await call('apply_changes', { commands: [{ type: 'create', object }] });

  expect(refused.body).toMatchObject({ error: { code: 'invalid_arguments', message: 'arguments/commands/0: create link cards with add_objects' } });
  expect(store.read().objects).toHaveLength(before);
});

it('reads a link card as its address, full title and kind of page', async () => {
  const long = 'T'.repeat(120);
  const ids = [
    must((await add({ type: 'link', url: 'https://docs.google.com/document/d/abc/edit', text: long })).created?.[0], 'doc'),
    must((await add({ type: 'link', url: 'https://example.com/post', text: 'Post' })).created?.[0], 'page'),
  ];
  const view = agentBoardView(store.read(), async () => undefined);
  const [doc, page] = await Promise.all(ids.map(id => view.body(must(view.object(id), id))));

  expect(doc).toMatchObject({ id: ids[0], type: 'link', url: 'https://docs.google.com/document/d/abc/edit', title: long, kind: 'Google Doc' });
  expect(page).toMatchObject({ url: 'https://example.com/post', title: 'Post', kind: 'Web page' });
  const read = (await callAgentTool(store, 'Planner', { requestId: 'link-read', tool: 'read_objects', arguments: { ids } })).body as { items: Record<string, unknown>[] };
  expect(read.items[0]).toMatchObject({ url: 'https://docs.google.com/document/d/abc/edit', kind: 'Google Doc' });
});

it('refuses a link title over 200 characters in a raw command, and keeps an empty title as the site', async () => {
  const id = must((await add({ type: 'link', url: 'https://example.com/doc', text: '' })).created?.[0], 'created id');
  const card = saved(id);
  expect(card.content).toMatchObject({ text: 'example.com' });

  const refused = await call('apply_changes', { commands: [{ type: 'set', objectId: id, field: 'text', value: 'x'.repeat(201), expected: card.revision, incarnation: card.incarnation }] });
  expect(refused.body).toMatchObject({ error: { code: 'invalid_arguments', message: 'arguments/commands/0: a link title is at most 200 characters' } });
  expect(saved(id).content).toEqual(card.content);
});
