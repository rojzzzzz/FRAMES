import { expect, it } from 'vitest';
import { applyRequest, createBoard, type Board, type Command } from '../src/domain/board';
import { agentBoardView, READ_LIMITS, SHARED_READ_CHARS, type DocumentSources, type SharedStores } from '../src/server/agent-board-view';
import type { SharedView } from '../src/domain/shared-state';
import { must, object  } from './helpers';

const host = { id: 'host-1', name: 'Host', kind: 'human' as const };
const apply = (board: Board, ...commands: Command[]) => applyRequest(board, { id: crypto.randomUUID(), commands }, host.id);
const note = (id: string, text: string) => ({ ...object(id), content: { text } });
const assetId = (n: number) => String(n).repeat(64);

/** A board with one Markdown document per source; `undefined` is a document whose file is missing. */
function withDocuments(sources: (string | undefined)[]) {
  let board = createBoard('View', host);
  const files = new Map<string, string>();
  sources.forEach((source, i) => {
    const id = assetId(i + 1);
    if (source !== undefined) files.set(id, source);
    board = apply(board,
      { type: 'asset', asset: { id, mediaType: 'text/markdown', size: 1, name: `doc-${i}.md` } },
      { type: 'create', object: { ...object(`doc-${i}`, 'document'), content: { text: '', assetId: id, images: {} } } });
  });
  const read: DocumentSources = async id => files.get(id);
  return { board, sources: read };
}
const noSources: DocumentSources = async () => undefined;

it('caps a document source at the read limit, or a smaller one the caller asks for', async () => {
  const { board, sources } = withDocuments(['s'.repeat(READ_LIMITS.sourceChars + 10), 'short']);
  const view = agentBoardView(board, sources);
  const [long, short] = board.objects;

  expect(await view.body(must(long, 'long'))).toMatchObject({ id: 'doc-0', title: 'doc-0.md', asset: { id: assetId(1) }, source: 's'.repeat(READ_LIMITS.sourceChars), truncated: true });
  expect(await view.body(must(long, 'long'), { sourceChars: 20 })).toMatchObject({ source: 's'.repeat(20), truncated: true });
  const whole = await view.body(must(short, 'short'), { sourceChars: 20 });
  expect(whole).toMatchObject({ source: 'short' });
  expect(whole).not.toHaveProperty('truncated');
});

it('marks a body whose document source is missing, and reading it reports file_not_found', async () => {
  const { board, sources } = withDocuments([undefined]);
  const view = agentBoardView(board, sources);
  const [doc] = board.objects;

  expect(await view.body(must(doc, 'doc'))).toEqual({ ...doc, missingSource: true });
  expect(await view.read(['doc-0'])).toMatchObject({ error: { code: 'file_not_found', details: { id: 'doc-0', assetId: assetId(1) } } });
});

it('sends bodies in order while they fit and lists the rest as outline entries', async () => {
  let board = createBoard('View', host);
  const ids = Array.from({ length: 10 }, (_, i) => `n-${i}`);
  board = apply(board, ...ids.map(id => ({ type: 'create' as const, object: note(id, `${id} ` + 'x'.repeat(500)) })));
  const view = agentBoardView(board, noSources);

  const part = await view.bodies(board.objects, { chars: 4000 });
  expect(part.truncated).toBe(true);
  expect(JSON.stringify(part.items).length).toBeLessThanOrEqual(4000);
  expect([...part.items.map(item => (item as { id: string }).id), ...part.omitted.map(entry => entry.id)]).toEqual(ids);
  expect(part.omitted[0]).toEqual(view.entry(must(board.objects[part.items.length], 'board.objects[part.items.length]')));
  expect(await view.bodies(board.objects.slice(0, 1), { chars: 4000 })).toMatchObject({ omitted: [], truncated: false });
});

it('pages reads at the byte limit and refuses a continuation after the board changes', async () => {
  let board = createBoard('View', host);
  const ids = ['large-1', 'large-2', 'large-3', 'large-4'];
  board = apply(board, ...ids.map(id => ({ type: 'create' as const, object: note(id, '界'.repeat(180_000)) })));

  const first = await agentBoardView(board, noSources).read(ids);
  if ('error' in first) throw new Error(first.error.message);
  expect(first.items.map(item => (item as { id: string }).id)).toEqual(ids.slice(0, 3));
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(READ_LIMITS.readPageBytes);

  const last = await agentBoardView(board, noSources).read(ids, { cursor: first.next });
  expect(last).toMatchObject({ revision: first.revision, items: [{ id: 'large-4' }] });
  expect(last).not.toHaveProperty('next');

  const changed = apply(board, { type: 'create', object: note('later', 'Later') });
  expect(await agentBoardView(changed, noSources).read(ids, { cursor: first.next })).toMatchObject({ error: { code: 'stale_cursor' } });
  expect(await agentBoardView(board, noSources).outline({ cursor: first.next })).toMatchObject({ error: { code: 'invalid_arguments', details: { path: 'arguments/cursor' } } });
});

it('pages the outline and reports unknown and removed IDs', async () => {
  let board = createBoard('View', host);
  board = apply(board, ...Array.from({ length: READ_LIMITS.outlinePage + 1 }, (_, i) => ({ type: 'create' as const, object: note(`n-${i}`, `Note ${i}\nMore`) })));
  const view = agentBoardView(board, noSources);

  const first = view.outline({});
  if ('error' in first) throw new Error(first.error.message);
  expect(first.entries).toHaveLength(READ_LIMITS.outlinePage);
  expect(first.entries[0]).toEqual({ id: 'n-0', type: 'note', title: 'Note 0', parent: null });
  expect(view.outline({ cursor: first.next })).toEqual({ revision: 1, entries: [{ id: 'n-200', type: 'note', title: 'Note 200', parent: null }] });
  expect(view.outline({ limit: 2 })).toMatchObject({ entries: [{ id: 'n-0' }, { id: 'n-1' }], next: expect.any(String) });
  expect(view.outline({ within: 'n-0' })).toMatchObject({ error: { code: 'invalid_arguments', details: { path: 'arguments/within' } } });

  const removed = apply(board, { type: 'delete', objectId: 'n-0', incarnation: 1, expected: 1 });
  expect(await agentBoardView(removed, noSources).read(['n-0', 'nope'])).toMatchObject({ error: { code: 'not_found', details: { ids: ['n-0', 'nope'], removedAt: { 'n-0': 2 } } } });
});

it('searches past the source read cap with short excerpts and skips missing sources', async () => {
  const { board: documents, sources } = withDocuments(['a'.repeat(READ_LIMITS.sourceChars + 10) + '\nA [SHIP] checklist', undefined]);
  const board = apply(documents, { type: 'create', object: note('note', 'A [Ship] note') });
  const view = agentBoardView(board, sources);

  const result = await view.search('[ship]');
  if ('error' in result) throw new Error(result.error.message);
  expect(result.entries.map(entry => entry.id)).toEqual(['doc-0', 'note']);
  expect(must(result.entries[0], 'result.entries[0]').match).toContain('[SHIP]');
  expect(must(result.entries[0], 'result.entries[0]').match.length).toBeLessThanOrEqual(200);
  expect(await view.search('[ship]', { limit: 1 })).toMatchObject({ entries: [{ id: 'doc-0' }], next: expect.any(String) });
});

it('describes the board in one capped line', () => {
  let board = createBoard('View', host);
  board = apply(board, ...Array.from({ length: 6 }, (_, i) => ({ type: 'create' as const, object: { ...object(`s-${i}`, 'section'), content: { text: `Section ${i} with a deliberately long title` } } })));
  expect(agentBoardView(board, noSources).hint()).toBe('rev 1 · 6 objects · 6 sections: Section 0 with a deliberately lo, Section 1 with a deliberately lo, Section 2 with a deliberately lo, Section 3 with a deliberately lo, … +2 more');
});
it('looks up board objects for context and leaves missing IDs undefined', () => {
  const board = apply(createBoard('View', host), { type: 'create', object: note('chosen', 'Chosen') });
  const view = agentBoardView(board, noSources);
  expect(view.object('chosen')).toEqual(board.objects[0]);
  expect(view.object('missing')).toBeUndefined();
});

/** A board with one HTML card, a second participant named Ann, and a shared store as the host keeps it. */
function pollCard(store: Partial<SharedView> | undefined) {
  const id = assetId(7);
  let board = createBoard('Poll', host);
  board = { ...board, participants: { ...board.participants, 'ann-1': { id: 'ann-1', name: 'Ann', kind: 'human' } } };
  board = apply(board,
    { type: 'asset', asset: { id, mediaType: 'text/html', size: 1, name: 'poll.html' } },
    { type: 'create', object: { ...object('poll', 'document'), content: { text: '', assetId: id, images: {} } } },
    { type: 'create', object: { ...object('plain', 'document'), content: { text: '', assetId: id, images: {} } } });
  const asked: unknown[] = [];
  const shared: SharedStores = async card => {
    asked.push(card);
    return card.objectId === 'poll' && store ? { revision: 1, keys: {}, owned: {}, ...store } : { revision: 0, keys: {}, owned: {} };
  };
  return { board, sources: (async () => '<h1>Poll</h1>') as DocumentSources, shared, asked };
}
const pollBody = async (store: Partial<SharedView> | undefined, id = 'poll') => {
  const { board, sources, shared } = pollCard(store);
  const view = agentBoardView(board, sources, shared);
  return view.body(must(board.objects.find(item => item.id === id), id));
};

it('gives an HTML card its shared keys and each vote with the name of the voter', async () => {
  const body = await pollBody({ revision: 4, keys: { question: 'Pick a name' }, owned: { 'host-1': 'Atlas', 'ann-1': 'Beacon' } });
  expect(body['shared']).toEqual({ keys: { question: 'Pick a name' }, owned: [{ participantId: 'host-1', name: 'Host', value: 'Atlas' }, { participantId: 'ann-1', name: 'Ann', value: 'Beacon' }] });
  expect(body['source']).toBe('<h1>Poll</h1>');
});

it('says nothing extra for a card that has no store, or when no store is offered', async () => {
  expect(await pollBody(undefined)).not.toHaveProperty('shared');
  expect(await pollBody(undefined, 'plain')).not.toHaveProperty('shared');
  const { board, sources } = pollCard({ keys: { a: 1 } });
  expect(await agentBoardView(board, sources).body(must(board.objects[0], 'poll'))).not.toHaveProperty('shared');
});

it('asks for the store of the card\'s object and incarnation, and only for an HTML card', async () => {
  const { board, sources, shared, asked } = pollCard({ keys: { a: 1 } });
  await agentBoardView(board, sources, shared).body(must(board.objects[0], 'poll'));
  expect(asked).toEqual([{ objectId: 'poll', incarnation: board.objects[0]!.incarnation }]);
  const markdown = withDocuments(['# Notes']);
  const none: SharedStores = async () => { throw new Error('A Markdown document has no store.'); };
  expect(await agentBoardView(markdown.board, markdown.sources, none).body(must(markdown.board.objects[0], 'doc'))).not.toHaveProperty('shared');
});

it('names an owner who has left the board by their ID only', async () => {
  const body = await pollBody({ owned: { 'gone-1': 'Atlas' } });
  expect(body['shared']).toEqual({ keys: {}, owned: [{ participantId: 'gone-1', value: 'Atlas' }] });
});

it('cuts a large store to the shared read limit and says how many keys and votes it left out', async () => {
  const votes = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`voter-${i}`, 'x'.repeat(1000)]));
  const body = (await pollBody({ keys: { question: 'Pick' }, owned: votes }))['shared'] as { keys: unknown; owned: unknown[]; truncated: boolean; omitted: { keys: number; owned: number } };
  expect(body.keys).toEqual({ question: 'Pick' });
  expect(body.truncated).toBe(true);
  expect(body.omitted).toEqual({ keys: 0, owned: 40 - body.owned.length });
  expect(body.owned.length).toBeGreaterThan(10);
  expect(body.owned.length).toBeLessThan(40);
  expect(JSON.stringify(body).length).toBeLessThanOrEqual(SHARED_READ_CHARS);
});

it('leaves out a single value that alone passes the shared read limit instead of cutting it', async () => {
  const body = (await pollBody({ keys: { small: 1, huge: 'y'.repeat(SHARED_READ_CHARS) } }))['shared'] as Record<string, any>;
  expect(body['keys']).toEqual({ small: 1 });
  expect(body['truncated']).toBe(true);
  expect(body['omitted']).toEqual({ keys: 1, owned: 0 });
});

it('cuts the shared values to a smaller limit when the caller asks, never past the read limit', async () => {
  const votes = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`voter-${i}`, 'x'.repeat(100)]));
  const { board, sources, shared } = pollCard({ owned: votes });
  const view = agentBoardView(board, sources, shared);
  const poll = must(board.objects.find(item => item.id === 'poll'), 'poll');
  const small = (await view.body(poll, { sharedChars: 1000 }))['shared'] as { owned: unknown[]; omitted: { owned: number } };
  expect(small.owned.length).toBeGreaterThan(0);
  expect(small.owned.length).toBeLessThan(10);
  expect(small.omitted.owned).toBe(40 - small.owned.length);
  expect(JSON.stringify(small).length).toBeLessThanOrEqual(1000);
  const larger = (await view.body(poll, { sharedChars: SHARED_READ_CHARS * 10 }))['shared'] as { owned: unknown[] };
  expect(larger.owned.length).toBe(40);
  const { items } = await view.bodies([poll], { chars: 100_000, sharedChars: 1000 });
  expect(((items[0] as Record<string, any>)['shared'] as { owned: unknown[] }).owned.length).toBe(small.owned.length);
});
