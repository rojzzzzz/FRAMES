import { afterEach, expect, it, vi } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { agentSecret } from '../src/server/agent-secret';
import { hostHeaders, cleanup, project } from './helpers';

const publicOrigin = 'https://board.example.ts.net';
let stops: (() => Promise<void>)[] = [];
afterEach(async () => { vi.useRealTimers(); for (const stop of stops) await stop(); stops = []; });

async function send(url: string, options: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {}) {
  const headers = options.body === undefined ? options.headers : { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) };
  const req = request(url, { ...options, headers });
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response; const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* Not JSON: a page or a file. */ }
  return { status: res.statusCode!, cookie: res.headers['set-cookie']?.[0].split(';')[0], body };
}

/** An image of `size` bytes; a different `seed` makes it a different file. */
const image = (size: number, seed = 0) => { const bytes = Buffer.alloc(size, 1); bytes.writeUInt32BE(seed); return bytes; };

async function host() {
  const folder = await project();
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'join-uploads-test', folder, undefined, undefined, { publicOrigin });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stops.push(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); await cleanup(folder); });
  const forwarded = { Host: 'board.example.ts.net', Origin: publicOrigin, 'X-Forwarded-For': '203.0.113.7' };
  /** A Share-link browser that has opened the page and not chosen a name yet. */
  const guest = async () => {
    const headers = { ...forwarded, Cookie: (await send(url + '/', { headers: forwarded })).cookie! };
    const me = ((await send(url + '/api/me', { headers })).body as { id: string }).id;
    return { headers, me };
  };
  const upload = (headers: Record<string, string>, bytes: Buffer, type = 'image/png') =>
    send(url + '/api/assets', { method: 'POST', headers: { ...headers, 'Content-Type': type, 'X-Frames-Asset-Name': 'icon.png' }, body: bytes });
  const save = (headers: Record<string, string>, commands: unknown[]) =>
    send(url + '/api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), commands }) });
  return { folder, store, url, guest, upload, save, local: { ...hostHeaders(server), Host: new URL(url).host, Origin: url, 'X-Frames-Board': store.boardId } };
}

it('takes an icon-sized image from a guest who has not joined, and nothing larger', async () => {
  const { guest, upload } = await host();
  const { headers } = await guest();

  expect((await upload(headers, image(2_000_000))).status).toBe(201);
  expect(await upload(headers, image(2_000_001))).toMatchObject({ status: 413, body: { error: 'Images can be up to 2 MB.' } });
  expect(await upload(headers, image(100), 'image/svg+xml')).toMatchObject({ status: 415, body: { error: 'Choose a PNG, JPEG or WebP image.' } });
});

it('keeps the usual limit for the host and a joined guest', async () => {
  const { guest, upload, save, local } = await host();
  const { headers, me } = await guest();
  expect((await save(headers, [{ type: 'rename', participantId: me, name: 'Ana' }])).status).toBe(200);

  expect((await upload(headers, image(3_000_000))).status).toBe(201);
  expect((await upload(local, image(3_000_000, 1))).status).toBe(201);
  expect((await upload(headers, image(100), 'image/svg+xml')).status).toBe(201);
});

const FULL = { status: 429, body: { error: 'Too many uploads right now. Try again in a minute or pick an icon.' } };
/** Every file the host has written for uploads, on the board or still waiting for a join. */
async function uploadedFiles(folder: string) {
  const list = (name: string) => readdir(join(folder, '.frames', name)).catch(() => [] as string[]);
  return [...await list('assets'), ...await list('join-uploads')];
}
/** Ten guests who have not joined, each holding a full-size icon: all the host keeps for them. */
async function fillUp({ guest, upload }: Pick<Awaited<ReturnType<typeof host>>, 'guest' | 'upload'>) {
  for (let seed = 0; seed < 10; seed++) expect((await upload((await guest()).headers, image(2_000_000, seed))).status).toBe(201);
}

it('refuses an icon once guests who have not joined hold 20 MB between them', async () => {
  const board = await host();
  await fillUp(board);

  expect(await board.upload((await board.guest()).headers, image(2_000_000, 99))).toMatchObject(FULL);
  expect(await uploadedFiles(board.folder)).toHaveLength(10);
});

it('keeps only the last icon a guest uploaded before joining', async () => {
  const { folder, guest, upload } = await host();
  const { headers } = await guest();

  for (let seed = 0; seed < 30; seed++) expect((await upload(headers, image(2_000_000, seed))).status).toBe(201);
  expect(await uploadedFiles(folder)).toHaveLength(1);
});

const joinWith = (me: string, asset: unknown, name: string) => [
  { type: 'asset', asset },
  { type: 'rename', participantId: me, name },
  { type: 'icon', participantId: me, icon: `asset/${(asset as { id: string }).id}` },
];

const idOf = (answer: { body: unknown }) => (answer.body as { id: string }).id;

it('joins a guest with the icon they uploaded, which then takes none of the total', async () => {
  const { folder, store, url, guest, upload, save } = await host();
  const bea = await guest();
  const uploaded = await upload(bea.headers, image(2_000_000, 100));

  expect((await save(bea.headers, joinWith(bea.me, uploaded.body, 'Bea'))).status).toBe(200);
  expect(store.read().participants[bea.me]!.icon).toBe(`asset/${idOf(uploaded)}`);
  expect((await send(`${url}/api/assets/${idOf(uploaded)}`)).status).toBe(200);
  expect(await readdir(join(folder, '.frames', 'join-uploads'))).toEqual([]);
  await fillUp({ guest, upload });
});

it('keeps an icon within the total when the save that would join is refused', async () => {
  const { folder, guest, upload, save, store } = await host();
  for (let seed = 0; seed < 10; seed++) {
    const each = await guest();
    const uploaded = await upload(each.headers, image(2_000_000, seed));
    // The name is the Host's, so the board refuses the whole save.
    expect((await save(each.headers, joinWith(each.me, uploaded.body, 'Host'))).status).toBe(400);
  }

  expect(await upload((await guest()).headers, image(2_000_000, 99))).toMatchObject(FULL);
  expect(await readdir(join(folder, '.frames', 'assets')).catch(() => [])).toEqual([]);
  expect(store.read().assets).toEqual({});
});

it('drops an icon left behind for a minute, so later guests can set theirs', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const board = await host();
  await fillUp(board);
  const late = await board.guest();
  vi.advanceTimersByTime(59_000);
  expect(await board.upload(late.headers, image(2_000_000, 99))).toMatchObject(FULL);

  vi.advanceTimersByTime(1_000);

  expect((await board.upload(late.headers, image(2_000_000, 99))).status).toBe(201);
  expect(await uploadedFiles(board.folder)).toHaveLength(1);
});

it('lets two guests wait with the same picture, and each join with it', async () => {
  const { guest, upload, save } = await host();
  const ana = await guest(), bea = await guest();
  const first = await upload(ana.headers, image(500)), second = await upload(bea.headers, image(500));
  // Ana changes their mind; Bea's picture must still be there.
  await upload(ana.headers, image(500, 1));

  expect((await save(bea.headers, joinWith(bea.me, second.body, 'Bea'))).status).toBe(200);
  const kim = await guest();
  expect((await save(kim.headers, joinWith(kim.me, first.body, 'Kim'))).status).toBe(200);
});

it('counts nothing the host and joined guests upload against the total', async () => {
  const board = await host();
  const ana = await board.guest();
  await board.save(ana.headers, [{ type: 'rename', participantId: ana.me, name: 'Ana' }]);
  for (let seed = 0; seed < 6; seed++) {
    await board.upload(ana.headers, image(3_000_000, seed));
    await board.upload(board.local, image(3_000_000, seed + 100));
  }

  await fillUp(board);
});

it('starts with nothing waiting after a restart, and never commits what waits', async () => {
  const first = await host();
  await fillUp(first);
  const store = await ProjectStore.open(first.folder);

  await store.addJoinIcon('browser-after-restart', image(2_000_000, 99), 'image/png', 'icon.png');

  expect(await uploadedFiles(first.folder)).toHaveLength(1);
  await agentSecret(first.folder);
  expect(await readFile(join(first.folder, '.frames', '.gitignore'), 'utf8')).toContain('join-uploads/\n');
});

it('takes one file in the save that joins, however often that save repeats it', async () => {
  const { guest, upload, save, store } = await host();
  const bea = await guest();
  const uploaded = await upload(bea.headers, image(500));
  const commands = joinWith(bea.me, uploaded.body, 'Bea');

  // Each repeat would have the host hold the file again while it checks the save.
  expect(await save(bea.headers, [commands[0], ...commands])).toMatchObject({ status: 403, body: { error: 'Join the board before making changes.' } });
  expect(store.read().assets).toEqual({});
});

it('takes a picture the host already has even when nothing more may wait', async () => {
  const board = await host();
  expect((await board.upload(board.local, image(2_000_000, 500))).status).toBe(201);
  await fillUp(board);

  expect((await board.upload((await board.guest()).headers, image(2_000_000, 500))).status).toBe(201);
});

it('goes on taking icons when a lapsed one cannot be removed', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const board = await host();
  await fillUp(board);
  // A folder where a waiting file was stands in for a file Windows will not let go of.
  const waiting = join(board.folder, '.frames', 'join-uploads');
  const [stuck] = await readdir(waiting);
  await rm(join(waiting, stuck!));
  await mkdir(join(waiting, stuck!));
  vi.advanceTimersByTime(60_000);

  expect((await board.upload((await board.guest()).headers, image(2_000_000, 99))).status).toBe(201);
});
