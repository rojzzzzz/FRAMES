import { expect, it } from 'vitest';
import { applyRequest, createBoard, type Board, type Command } from '../src/domain/board';
import { agentBoardView, READ_LIMITS, type DocumentSources } from '../src/server/agent-board-view';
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
