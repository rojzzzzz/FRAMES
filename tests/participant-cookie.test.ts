import { afterEach, expect, it } from 'vitest';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(stops.splice(0).map(stop => stop())); });

/** A board host on its own port, like a second FRAMES board open on the same machine. */
async function board() {
  const folder = await project('Cookie ');
  const client = join(folder, 'client');
  await mkdir(client, { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'cookie-test', client, undefined, undefined, { publicOrigin: 'https://board.example.ts.net' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const guest = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7' };
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stops.push(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; await cleanup(folder); });
  const open = async (cookie?: string) => {
    const response = await fetch(origin + '/', { headers: { ...guest, ...(cookie ? { Cookie: cookie } : {}) } });
    return { status: response.status, setCookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const me = async (cookie: string) => (await (await fetch(origin + '/api/me', { headers: { ...guest, Cookie: cookie } })).json()).id as string;
  return { boardId: store.boardId, open, me };
}

const legacyCookie = (boardId: string, token = randomUUID()) => `frames_${createHash('sha256').update(boardId).digest('hex')}=${token}`;

it('opens a board for a browser carrying hundreds of old board cookies', async () => {
  const { open } = await board();
  const old = Array.from({ length: 600 }, () => legacyCookie(randomUUID())).join('; ');
  expect(old.length).toBeGreaterThan(64_000);
  expect((await open(old)).status).toBe(200);
});

it('gives a browser one cookie for every board it opens', async () => {
  const first = await board(), second = await board();
  const { setCookie: cookie } = await first.open();
  expect(cookie).toBeDefined();
  expect(await second.open(cookie)).toEqual({ status: 200, setCookie: undefined });
  expect(await second.me(cookie!)).toBe(await first.me(cookie!));
});

it('keeps a browser the same participant on a board it joined with a board cookie', async () => {
  const joined = await board(), other = await board();
  const legacy = legacyCookie(joined.boardId);
  const participant = await joined.me(legacy);
  expect(participant).toMatch(/^browser-/);
  const { setCookie: shared } = await other.open(legacy);
  expect(shared).toBeDefined();
  const both = `${shared}; ${legacy}`;
  expect(await joined.open(both)).toEqual({ status: 200, setCookie: undefined });
  expect(await joined.me(both)).toBe(participant);
  expect(await joined.me(`${legacy}; ${shared}`)).toBe(participant);
});
