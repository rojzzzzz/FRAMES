import { hostHeaders, must } from './helpers';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { HostLog } from '../src/server/host-log';
import { ProjectStore } from '../src/server/store';

/** A board host in this process, with Share-link guests that can join it: the local address always saves as Host. */
export async function host(folder: string, log = new HostLog()) {
  const client = join(folder, 'client');
  await mkdir(client, { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder, undefined, log);
  const publicOrigin = 'https://board.example.ts.net';
  const server = createBoardServer(store, 'test-host', client, undefined, undefined, { publicOrigin }, log);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const guestHeaders = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7' };
  const stop = async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; };
  /** A browser that has opened the board, keeping its cookie across restarts. */
  const join_ = async (cookie?: string) => {
    const fresh = cookie === undefined;
    cookie ??= must((await fetch(local + '/', { headers: guestHeaders })).headers.get('set-cookie')!.split(';')[0], 'guest cookie');
    const headers = { ...guestHeaders, Cookie: cookie, Origin: publicOrigin, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' };
    // A guest must name themselves before saving anything else.
    if (fresh) {
      const { id } = await (await fetch(local + '/api/me', { headers })).json();
      await fetch(local + '/api/commands', { method: 'POST', headers, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name: 'Guest ' + id.slice(-6) }] }) });
    }
    return {
      cookie,
      get: async (path: string) => (await fetch(local + path, { headers })).json(),
      post: (path: string, body: unknown, extra: Record<string, string> = {}) => fetch(local + path, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) }),
      postText: (path: string, text: string) => fetch(local + path, { method: 'POST', headers, body: text }),
    };
  };
  /** The host's board page: it reads and removes past members with the headers a same-origin page sends. */
  const page = { ...hostHeaders(server), 'X-Frames-Board': store.boardId, Origin: local, 'Content-Type': 'application/json' };
  const members = async () => (await fetch(local + '/api/members', { headers: { ...hostHeaders(server), 'X-Frames-Board': store.boardId } })).json();
  const remove = (ids: string[]) => fetch(local + '/api/members/remove', { method: 'POST', headers: page, body: JSON.stringify({ ids }) });
  /** The removed members a guest's board is told of when it polls. */
  const removedOnPoll = async () => JSON.parse(decodeURIComponent((await fetch(local + '/api/board', { headers: hostHeaders(server) })).headers.get('x-frames-past') ?? '[]')) as string[];
  /** Who a board is told is online when it asks for the board. */
  const onlineOnPoll = async () => JSON.parse(decodeURIComponent((await fetch(local + '/api/board', { headers: hostHeaders(server) })).headers.get('x-frames-online') ?? '[]')) as string[];
  return { headers: hostHeaders(server), join: join_, stop, members, remove, removedOnPoll, onlineOnPoll, local, store };
}
