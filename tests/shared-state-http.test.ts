import { afterEach, expect, it, vi } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { callAgentTool } from '../src/server/agent';
import { mentionPayload } from '../src/server/mention-context';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { HostLog } from '../src/server/host-log';
import { versionOf } from '../src/domain/board';
import { hostHeaders, cleanup, object, project } from './helpers';

const publicOrigin = 'https://board.example.ts.net';
const json = 'application/json';
let stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops) await stop(); stops = []; });

async function send(url: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const headers = options.body === undefined ? options.headers : { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) };
  const req = request(url, { ...options, headers });
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response;
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* A page. */ }
  return { status: res.statusCode!, headers: res.headers, setCookie: res.headers['set-cookie']?.[0]?.split(';')[0], text, body: body as any };
}

/** A board whose people joined before the local address acted as Host, when its browser made a participant of its own. */
async function serveOlderBoard() {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') });
  try { return await serve(); } finally { vi.useRealTimers(); }
}

async function serve(log = new HostLog()) {
  const folder = await project();
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder, undefined, log);
  const server = createBoardServer(store, 'shared-test', folder, 'secret', undefined, { publicOrigin }, log);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stops.push(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); await cleanup(folder); });
  const local = { ...hostHeaders(server), Host: new URL(url).host, Origin: url, 'X-Frames-Board': store.boardId };
  const asset = (await send(url + '/api/assets', { method: 'POST', headers: { ...local, 'Content-Type': 'text/html', 'X-Frames-Asset-Name': 'poll.html' }, body: '<h1>Poll</h1>' })).body as { id: string };
  const created = await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json }, body: JSON.stringify({ id: 'poll', commands: [
    { type: 'asset', asset }, { type: 'create', object: { ...object('poll-card', 'document'), content: { text: 'poll.html', assetId: asset.id } } },
  ] }) });
  expect(created.status).toBe(200);
  const card = store.read().objects.find(item => item.id === 'poll-card')!;
  const guest = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7', Origin: publicOrigin, 'X-Frames-Board': store.boardId };
  const cookie = async () => (await send(url + '/', { headers: guest })).setCookie!;
  const enroll = async (name: string) => {
    const Cookie = await cookie();
    const { id } = (await send(url + '/api/me', { headers: { ...guest, Cookie } })).body as { id: string };
    await send(url + '/api/commands', { method: 'POST', headers: { ...guest, Cookie, 'Content-Type': json },
      body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name }] }) });
    return { id, headers: { ...guest, Cookie } };
  };
  const path = `/api/html-apps/poll-card/${card.incarnation}/${asset.id}`;
  const who = {
    host: { headers: local },
    ann: await enroll('Ann'), bob: await enroll('Bob'),
    unjoined: { headers: { ...guest, Cookie: await cookie() } },
    stranger: { headers: guest },
  };
  const get = (as: { headers: Record<string, string> }, query = '') => send(url + path + '/shared' + query, { headers: as.headers });
  const post = (as: { headers: Record<string, string> }, body: unknown) => send(url + path + '/shared', { method: 'POST', headers: { ...as.headers, 'Content-Type': json },
    body: JSON.stringify(body) });
  return { url, store, folder, path, local, who, get, post, asset: asset.id, card };
}

it('lets joined collaborators write keys and their own value and shows every one of them the result with names and icons', async () => {
  const { who, get, post, store } = await serve();
  expect((await post(who.host, { key: 'question', value: 'Pick a name' })).status).toBe(200);
  expect((await post(who.ann, { mine: true, value: 'Atlas' })).status).toBe(200);
  const last = await post(who.bob, { mine: true, value: 'Beacon' });
  expect(last.body).toMatchObject({ revision: 3, keys: { question: 'Pick a name' }, owned: { [who.ann.id]: 'Atlas', [who.bob.id]: 'Beacon' } });
  const seen = (await get(who.bob)).body;
  const board = store.read().participants;
  expect(seen.me).toEqual({ id: who.bob.id, name: 'Bob', icon: board[who.bob.id]!.icon });
  expect(seen.people).toEqual({ [who.ann.id]: { name: 'Ann', icon: board[who.ann.id]!.icon }, [who.bob.id]: { name: 'Bob', icon: board[who.bob.id]!.icon } });
  expect(seen.canWrite).toBe(true);
  expect(Object.keys(seen).sort()).toEqual(['canWrite', 'generation', 'keys', 'me', 'owned', 'people', 'revision', 'tag']);
});

it('retries merging the old Host identity when its HTML card data cannot be transferred', async () => {
  const { url, path, folder, local, who, store } = await serveOlderBoard();
  const saved = await send(url + path, { method: 'PUT', headers: { ...who.ann.headers, 'Content-Type': json, 'X-Frames-App-Revision': '1' },
    body: JSON.stringify([['favorite', 'Atlas']]) });
  expect(saved.status).toBe(204);
  const destination = join(folder, '.frames', 'app-storage', store.ownerId);
  await writeFile(destination, 'in the way');
  const headers = { ...local, Cookie: who.ann.headers.Cookie! };
  const failed = await send(url + path, { headers });
  expect([failed.status, failed.body]).toEqual([503, { error: 'FRAMES could not move your card data. Try again.' }]);
  expect((await ProjectStore.open(folder)).read().participants[who.ann.id]?.name).toBe('Ann');
  await rm(destination);
  const card = await send(url + path, { headers });
  expect(card.status).toBe(200);
  expect(card.text).toContain('Atlas');
  expect((await ProjectStore.open(folder)).read().participants[who.ann.id]).toBeUndefined();
});

it('brings over the latest card data after a partial identity merge fails', async () => {
  const { url, path, folder, local, who, store, asset } = await serveOlderBoard();
  await store.change({ id: 'second-card', commands: [{ type: 'create', object: { ...object('second', 'document'), content: { text: 'Another poll', assetId: asset } } }] });
  const second = store.read().objects.find(item => item.id === 'second')!;
  const secondPath = `/api/html-apps/second/${second.incarnation}/${asset}`;
  const save = (which: string, revision: number, favorite: string) => send(url + which, { method: 'PUT',
    headers: { ...who.ann.headers, 'Content-Type': json, 'X-Frames-App-Revision': String(revision) }, body: JSON.stringify([['favorite', favorite]]) });
  const data = join(folder, '.frames', 'app-storage');
  expect((await save(path, 1, 'Atlas')).status).toBe(204);
  const [first] = await readdir(join(data, who.ann.id));
  expect((await save(secondPath, 1, 'Beacon')).status).toBe(204);
  const later = (await readdir(join(data, who.ann.id))).find(name => name !== first)!;
  // Block whichever snapshot the migration reads last, so one card has already been copied.
  const files = [first!, later].sort(), blocked = join(data, store.ownerId, files[1]!);
  await mkdir(blocked, { recursive: true });
  const headers = { ...local, Cookie: who.ann.headers.Cookie! };
  expect((await send(url + path, { headers })).body).toEqual({ error: 'FRAMES could not move your card data. Try again.' });
  expect(await readdir(join(data, store.ownerId))).toEqual(files);
  const copiedPath = files[0] === first ? path : secondPath;
  expect((await save(copiedPath, 2, 'Compass')).status).toBe(204);
  await rmdir(blocked);
  const recovered = await send(url + copiedPath, { headers });
  expect(recovered.status).toBe(200);
  expect(recovered.text).toContain('Compass');
});

it('a damaged personal card file cannot lock the old Host out of the board', async () => {
  const { url, path, folder, local, who, store } = await serveOlderBoard();
  const save = await send(url + path, { method: 'PUT', headers: { ...who.ann.headers, 'Content-Type': json, 'X-Frames-App-Revision': '1' },
    body: '[ ["favorite", "Atlas"] ]' });
  expect(save.status).toBe(204);
  const data = join(folder, '.frames', 'app-storage');
  const [file] = await readdir(join(data, who.ann.id));
  await writeFile(join(data, who.ann.id, file!), '{"entries":');
  const board = await send(url + '/api/board', { headers: { ...local, Cookie: who.ann.headers.Cookie! } });
  expect(board.status).toBe(200);
  expect(board.body.participants[store.ownerId].name).toBe('Ann');
  expect(board.body.participants[who.ann.id]).toBeUndefined();
});

it.each(['{"keys":', '{"revision":2,"keys":{},"owned":[]}'])('runs a card again after its shared data is damaged (%s)', async damaged => {
  const log = new HostLog();
  const { path, folder, local, who, post, card: object } = await serve(log);
  const previous = await post(who.host, { key: 'round', value: 1 });
  expect(previous.status).toBe(200);
  const records = join(folder, '.frames', 'shared-state');
  const [record] = await readdir(records);
  await writeFile(join(records, record!), damaged);
  // A new store has to read the damaged file from disk.
  const restarted = await ProjectStore.open(folder, undefined, log);
  const server = createBoardServer(restarted, 'restarted-test', folder, 'secret', undefined, { publicOrigin }, log);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  stops.unshift(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { ...local, ...hostHeaders(server), Host: new URL(origin).host, Origin: origin };
  const card = await send(origin + path, { headers });
  expect(card.status).toBe(200);
  expect(card.text).toContain('Poll');
  expect(log.lastError?.doing).toBe('reading an HTML card’s shared data');
  expect(log.lastError?.message).toContain('The card’s shared data was damaged.');
  const cleared = await send(origin + path + '/shared?after=' + previous.body.tag, { headers });
  expect(cleared.body).toMatchObject({ revision: 0, keys: {}, owned: {} });
  expect(cleared.body.generation).not.toBe(previous.body.generation);
  const fixed = await send(origin + path + '/shared', { method: 'POST', headers: { ...headers, 'Content-Type': json }, body: '{"key":"round","value":2}' });
  expect(fixed.body).toMatchObject({ revision: 1, keys: { round: 2 } });
  expect(fixed.body.generation).toBe(cleared.body.generation);
  expect(await (await ProjectStore.open(folder)).shared.read({ objectId: object.id, incarnation: object.incarnation })).toMatchObject({ keys: { round: 2 } });
});

it('lets a guest who has not joined read but refuses their writes with a reason', async () => {
  const { who, get, post } = await serve();
  await post(who.ann, { key: 'question', value: 'Pick a name' });
  for (const reader of [who.unjoined, who.stranger]) {
    const seen = await get(reader);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ keys: { question: 'Pick a name' }, me: null, canWrite: false });
    const refused = await post(reader, { mine: true, value: 'Sneaky' });
    expect([refused.status, refused.body.error]).toEqual([403, reader === who.stranger ? 'Enable cookies in your browser to join this board.' : 'Join the board before making changes.']);
  }
  expect((await get(who.host)).body.owned).toEqual({});
});

it('refuses a write from another page or without the board header, and a change to anyone else\'s value', async () => {
  const { who, post, get, url, path, local } = await serve();
  const foreign = await send(url + path + '/shared', { method: 'POST', headers: { ...local, Origin: 'https://other.example', 'Content-Type': json }, body: JSON.stringify({ key: 'a', value: 1 }) });
  const bare = await send(url + path + '/shared', { method: 'POST', headers: { Host: local.Host, 'Content-Type': json }, body: JSON.stringify({ key: 'a', value: 1 }) });
  expect([foreign.status, bare.status]).toEqual([403, 403]);
  const other = await post(who.ann, { mine: true, participant: who.bob.id, value: 'x' });
  expect([other.status, other.body.error]).toEqual([400, 'This change to shared data is not valid.']);
  expect((await get(who.bob)).body).toMatchObject({ keys: {}, owned: {} });
});

it('answers 204 when a reader already has the latest revision, and 404 for a card that is not there', async () => {
  const { who, get, post, url, path } = await serve();
  await post(who.ann, { key: 'a', value: 1 });
  const current = (await get(who.bob)).body.tag as string;
  expect((await get(who.bob, '?after=' + current)).status).toBe(204);
  expect((await get(who.bob, '?after=stale')).status).toBe(200);
  await post(who.ann, { key: 'a', value: 2 });
  expect((await get(who.bob, '?after=' + current)).status).toBe(200);
  // A reader who has a name change still to learn is not current either.
  const named = (await get(who.bob)).body.tag as string;
  await send(url + '/api/commands', { method: 'POST', headers: { ...who.ann.headers, 'Content-Type': json }, body: JSON.stringify({ id: 'rename-ann', commands: [{ type: 'rename', participantId: who.ann.id, name: 'Annie' }] }) });
  await post(who.ann, { mine: true, value: 'x' });
  const renamed = await get(who.bob, '?after=' + named);
  expect([renamed.status, renamed.body.people[who.ann.id].name]).toEqual([200, 'Annie']);
  expect((await send(url + path.replace('poll-card', 'missing') + '/shared', { headers: who.bob.headers })).status).toBe(404);
});

it('answers 413 past 64 KiB and 429 for a burst, each with its reason', async () => {
  const { who, post } = await serve();
  const big = await post(who.ann, { key: 'big', value: 'x'.repeat(70 * 1024) });
  expect([big.status, big.body.error]).toEqual([413, 'A card can keep up to 64 KiB of shared data.']);
  const burst = await Promise.all(Array.from({ length: 30 }, (_, n) => post(who.bob, { key: 'n', value: n })));
  const dropped = burst.filter(answer => answer.status === 429);
  expect(dropped.length).toBeGreaterThanOrEqual(10);
  expect(dropped.every(answer => answer.body.error === 'A card can make 10 changes a second. Wait a moment and try again.')).toBe(true);
  expect(burst.filter(answer => answer.status === 200)).toHaveLength(30 - dropped.length);
});

it('serves the running card its current shared state, and keeps votes out of the board history', async () => {
  const { who, post, url, path, store, get } = await serve();
  await post(who.ann, { key: 'question', value: 'Pick a name' });
  const before = store.read();
  for (let n = 0; n < 5; n++) await post(who.bob, { mine: true, value: n });
  expect(store.read()).toEqual(before);
  const page = await send(url + path, { headers: who.unjoined.headers });
  expect(page.status).toBe(200);
  expect(page.text).toContain('Pick a name');
  expect(page.text).toContain('\\"canWrite\\":false');
  await post(who.ann, { key: '__proto__', value: { polluted: true } });
  expect((await send(url + path, { headers: who.bob.headers })).text).toContain('\\"__proto__\\":{\\"polluted\\":true}');
  const noCookie = await send(url + path, { headers: who.stranger.headers });
  expect(noCookie.status).toBe(200);
  expect((await get(who.host)).body.canWrite).toBe(true);
});

it('announces every change on the board poll, also when the board itself has not changed', async () => {
  const { who, post, url, store, local } = await serve();
  const poll = () => send(`${url}/api/board?board=${store.boardId}&after=${store.revision}`, { headers: local });
  const first = await poll();
  expect(first.status).toBe(204);
  expect(first.headers['x-frames-shared']).toMatch(/^[0-9a-f]{8}\.0\.\d+$/);
  expect((await poll()).headers['x-frames-shared']).toBe(first.headers['x-frames-shared']);
  await post(who.ann, { key: 'a', value: 1 });
  const second = await poll();
  expect(second.headers['x-frames-shared']).toBe(first.headers['x-frames-shared']!.replace(/\.0\./, '.1.'));
  expect((await send(url + '/api/board', { headers: local })).headers['x-frames-shared']).toBe(second.headers['x-frames-shared']);
});

it('removes the store with the card, and an undone removal brings the card back empty', async () => {
  const { who, post, get, url, local, store, folder } = await serve();
  await post(who.ann, { key: 'a', value: 1 });
  const card = store.read().objects.find(item => item.id === 'poll-card')!;
  const removed = await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json },
    body: JSON.stringify({ id: 'remove', commands: [{ type: 'delete', objectId: card.id, expected: card.revision, incarnation: card.incarnation }] }) });
  expect(removed.status).toBe(200);
  expect((await get(who.ann)).status).toBe(404);
  const undone = await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json },
    body: JSON.stringify({ id: 'undo', commands: [], revert: store.revision, expectedRevision: store.revision }) });
  expect(undone.status).toBe(200);
  expect((await get(who.ann)).body).toMatchObject({ keys: {}, owned: {}, revision: 0 });
  expect(await readFile(join(folder, '.frames', 'board.json'), 'utf8')).toContain('poll-card');
});

it('keeps the values when the card\'s source changes, and across a restart of the host', async () => {
  const { who, post, url, local, store, folder, card, path, get } = await serve();
  await post(who.ann, { key: 'a', value: 1 });
  const edited = (await send(url + '/api/assets', { method: 'POST', headers: { ...local, 'Content-Type': 'text/html', 'X-Frames-Asset-Name': 'poll.html' }, body: '<h1>Poll, fixed</h1>' })).body as { id: string };
  const saved = await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json }, body: JSON.stringify({ id: 'edit', commands: [
    { type: 'asset', asset: edited }, { type: 'set', objectId: card.id, field: 'assetId', value: edited.id, expected: Number(card.revision), incarnation: card.incarnation },
  ] }) });
  expect(saved.status).toBe(200);
  const next = path.replace(/[0-9a-f]{64}$/, edited.id);
  expect((await send(url + next + '/shared', { headers: who.bob.headers })).body).toMatchObject({ keys: { a: 1 }, revision: 1 });
  await store.idle();
  const reopened = await ProjectStore.open(folder);
  expect((await reopened.shared.read({ objectId: card.id, incarnation: card.incarnation })).keys).toEqual({ a: 1 });
  expect(get).toBeDefined();
});

it('lets an agent read the votes and who cast them through read_objects, and nothing extra before anyone has voted', async () => {
  const { who, post, store } = await serve();
  const read = async () => (await callAgentTool(store, 'Claude Code', {
    requestId: 'r' + Math.random(), tool: 'read_objects', arguments: { ids: ['poll-card'] },
  })).body as { items: { shared?: unknown; source: string }[] };
  const before = (await read()).items[0]!;
  expect(before.source).toBe('<h1>Poll</h1>');
  expect(before).not.toHaveProperty('shared');
  await post(who.host, { key: 'question', value: 'Pick a name' });
  await post(who.ann, { mine: true, value: 'Atlas' });
  await post(who.bob, { mine: true, value: 'Beacon' });
  expect((await read()).items[0]!.shared).toEqual({
    keys: { question: 'Pick a name' },
    owned: [{ participantId: who.ann.id, name: 'Ann', value: 'Atlas' }, { participantId: who.bob.id, name: 'Bob', value: 'Beacon' }],
  });
});

it('gives a mention the small votes of the card it is about, and leaves a large one to read_objects', async () => {
  const { who, post, store, url, local } = await serve();
  await post(who.ann, { mine: true, value: 'Atlas' });
  await post(who.bob, { mine: true, value: 'x'.repeat(3000) });
  const asked = await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json }, body: JSON.stringify({ id: 'ask', commands: [
    { type: 'discuss', discussion: { id: 'about-poll', objectId: 'poll-card', message: { id: 'ask-1', text: 'Who won?', mentions: [], selection: [] } } },
  ] }) });
  expect(asked.status).toBe(200);
  const payload = await mentionPayload(store, { discussionId: 'about-poll', messageId: 'ask-1', agentName: 'Claude Code' });
  expect((payload.origin as { shared: unknown }).shared).toEqual({
    keys: {}, owned: [{ participantId: who.ann.id, name: 'Ann', value: 'Atlas' }], truncated: true, omitted: { keys: 0, owned: 1 },
  });
});

it('delivers transient card and discussion effects to every browser through unchanged board polls', async () => {
  const { url, store, path, who, local } = await serve();
  const before = store.read();
  const trigger = await send(url + path + '/effect', { method: 'POST', headers: { ...who.ann.headers, 'Content-Type': json }, body: JSON.stringify({ kind: 'confetti' }) });
  expect(trigger.status).toBe(200);
  for (const reader of [who.host, who.bob, who.unjoined]) {
    const poll = await send(`${url}/api/board?board=${store.boardId}&after=${store.revision}`, { headers: reader.headers });
    expect(poll.status).toBe(204);
    expect(JSON.parse(decodeURIComponent(String(poll.headers['x-frames-effect'])))).toMatchObject({ kind: 'confetti', name: 'Ann', card: 'poll.html' });
  }
  expect((await send(url + '/api/effects', { method: 'POST', headers: { ...local, 'Content-Type': json }, body: JSON.stringify({ kind: 'rain' }) })).body).toEqual({ played: false });
  expect(store.read()).toEqual(before);
});
it('accepts rain from discussion and refuses effects from unjoined people and stale cards', async () => {
  const { url, path, who, store } = await serve();
  const post = (address: string, headers: Record<string, string>) => send(url + address, { method: 'POST', headers: { ...headers, 'Content-Type': json }, body: JSON.stringify({ kind: 'rain' }) });
  expect((await post('/api/effects', who.unjoined.headers)).status).toBe(403);
  expect((await post(path.replace('poll-card', 'gone') + '/effect', who.ann.headers)).status).toBe(404);
  expect((await post('/api/effects', who.bob.headers)).body).toEqual({ played: true });
  expect(store.effects.current()).toMatchObject({ kind: 'rain', name: 'Bob' });
});

it('attributes effects to the displayed card name and bounds headers even for large card source text', async () => {
  const { url, path, who, store, card } = await serve();
  await store.change({ id: 'rename-card', commands: [
    { type: 'set', objectId: card.id, incarnation: card.incarnation, expected: versionOf(card, 'name'), field: 'name', value: 'Roulette' },
    { type: 'set', objectId: card.id, incarnation: card.incarnation, expected: versionOf(card, 'text'), field: 'text', value: 'x'.repeat(100000) },
  ] }, store.ownerId);
  const effect = await send(url + path + '/effect', { method: 'POST', headers: { ...who.ann.headers, 'Content-Type': json }, body: JSON.stringify({ kind: 'rain' }) });
  expect(effect.status).toBe(200);
  const poll = await send(`${url}/api/board?board=${store.boardId}&after=${store.revision}`, { headers: who.bob.headers });
  expect(poll.status).toBe(204);
  const header = String(poll.headers['x-frames-effect']);
  expect(header.length).toBeLessThan(2000);
  expect(JSON.parse(decodeURIComponent(header))).toMatchObject({ name: 'Ann', card: 'Roulette' });
});
