import { expect, it } from 'vitest';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

async function host(folder: string) {
  const client = join(folder, 'client');
  await mkdir(client, { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'test-host', client);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stop = async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; };
  /** A browser that has opened the board, keeping its cookie across restarts. */
  const join_ = async (cookie?: string) => {
    cookie ??= (await fetch(origin + '/')).headers.get('set-cookie')!.split(';')[0];
    const headers = { Cookie: cookie, Origin: origin, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' };
    return {
      cookie,
      get: async (path: string) => (await fetch(origin + path, { headers })).json(),
      post: (path: string, body: unknown, extra: Record<string, string> = {}) => fetch(origin + path, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) }),
      postText: (path: string, text: string) => fetch(origin + path, { method: 'POST', headers, body: text }),
    };
  };
  return { join: join_, stop };
}

const say = (id: string) => ({ id: 'save-' + id, commands: [{ type: 'discuss', discussion: { id: 'thread-' + id, objectId: null, message: { id, text: 'Hello', mentions: [] } } }] });

it('clears messages for one browser only, leaves the board as it was, and remembers it across restarts', async () => {
  const folder = await project('Cleared ');
  let running = await host(folder);
  try {
    const me = await running.join(), other = await running.join();
    expect((await me.post('/api/commands', say('m1'))).status).toBe(200);
    expect((await me.post('/api/commands', say('m2'))).status).toBe(200);
    const before = await me.get('/api/board');

    const [first, second] = await Promise.all([me.post('/api/cleared', ['m1']), me.post('/api/cleared', ['m2', 'unknown'])]);
    expect([first.status, second.status]).toEqual([200, 200]);

    expect(await me.get('/api/cleared')).toEqual(['m1', 'm2']);
    expect(await other.get('/api/cleared')).toEqual([]);
    expect(await me.get('/api/board')).toEqual(before);

    await running.stop();
    running = await host(folder);
    expect(await (await running.join(me.cookie)).get('/api/cleared')).toEqual(['m1', 'm2']);
  } finally {
    await running.stop();
    await cleanup(folder);
  }
});

it('refuses a clear that does not come from this board in a browser that has opened it', async () => {
  const folder = await project('Cleared refused ');
  const running = await host(folder);
  try {
    const me = await running.join();
    expect((await me.post('/api/cleared', ['m1'], { Origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await me.post('/api/cleared', ['m1'], { 'X-Frames-Board': 'another' })).status).toBe(403);
    expect((await me.post('/api/cleared', ['m1'], { Cookie: '' })).status).toBe(403);
    expect((await me.post('/api/cleared', { ids: 'm1' })).status).toBe(400);
    const unreadable = await me.postText('/api/cleared', '["m1"');
    expect(unreadable.status).toBe(400);
    expect(await unreadable.json()).toEqual({ error: 'List the messages to clear.' });
    expect(await me.get('/api/cleared')).toEqual([]);
  } finally {
    await running.stop();
    await cleanup(folder);
  }
});
