import { expect, it } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectAgents } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, must, cleanup, object, project  } from './helpers';

function recordingAgent(runs: MentionPayload[]) {
  return connectAgents({ Codex: { async open() { return { async run(payload) { runs.push(payload as MentionPayload); return { status: 'completed', explanation: 'Done.' }; } }; } } });
}

async function fetch(url: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const req = request(url, options);
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response; const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  return { status: res.statusCode, cookie: res.headers['set-cookie']?.[0].split(';')[0], json: async () => JSON.parse(Buffer.concat(chunks).toString()) };
}

it('lets a public participant save and catch up, without exposing host files or agent tools', async () => {
  const folder = await project();
  await writeFile(join(folder, 'index.html'), '<html></html>');
  const sharing = { publicOrigin: 'https://board.example.ts.net' };
  const runs: MentionPayload[] = [];
  const adapter = recordingAgent(runs);
  const server = createBoardServer(await ProjectStore.open(folder), 'public-test', folder, 'test-secret', adapter, sharing);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}`;
  const publicHeaders = { Host: 'board.example.ts.net', Origin: sharing.publicOrigin };
  const cookie = (await fetch(url + '/', { headers: publicHeaders })).cookie!;
  const headers = { ...publicHeaders, Cookie: cookie };
  try {
    await server.agentsConnected();
    const me = (await (await fetch(url + '/api/me', { headers })).json()).id;
    expect((await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'join', commands: [{ type: 'rename', participantId: me, name: 'Ana' }] }) })).status).toBe(200);
    const response = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'remote', commands: [{ type: 'create', object: object('remote-note') }] }) });
    expect(response.status).toBe(200);
    expect((await (await fetch(url + '/api/board', { headers })).json()).objects[0].id).toBe('remote-note');
    const board = await (await fetch(url + '/api/board', { headers })).json();
    const guest = await (await fetch(url + '/api/me', { headers })).json();
    expect(guest.id).not.toBe(board.ownerId);
    expect(board.objects[0].provenance.createdBy).toBe(guest.id);
    const agent = Object.values(board.participants).find((p: any) => p.name === 'Codex') as { id: string };
    const mention = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mention', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'remote-note', message: { id: 'ask', text: '@Codex explain', mentions: [agent.id] } } }] }) });
    expect(mention.status).toBe(200);
    await server.idleAgentTasks();
    expect(runs).toHaveLength(1);
    expect(must(runs[0], 'runs[0]').request.from).toBe(board.participants[guest.id].name);
    expect((await fetch(url + '/api/agent/tools', { headers: { ...headers, Authorization: 'Bearer test-secret' } })).status).toBe(403);
    for (const path of ['/.frames/agent-secret', '/README.md', '/%2e%2e%2fpackage.json']) expect((await fetch(url + path, { headers })).status).toBe(404);
    expect((await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, Origin: 'https://other.example', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect((await fetch(url + '/api/board', { headers: { Host: 'other.example', 'X-Forwarded-Host': 'board.example.ts.net' } })).status).toBe(403);
  } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); }
});

it.each([undefined, 'frames_invalid=not-a-browser', 'invalid'])('refuses a Share-link write without a valid browser cookie (%s)', async cookie => {
  const folder = await project();
  const store = await ProjectStore.open(folder);
  const runs: MentionPayload[] = [];
  const adapter = recordingAgent(runs);
  const server = createBoardServer(store, 'cookie-test', undefined, undefined, adapter, { publicOrigin: 'https://board.example.ts.net' });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { Host: 'board.example.ts.net', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) };
  try {
    await server.agentsConnected();
    const before = await (await fetch(url + '/api/board', { headers })).json();
    const agent = Object.values(before.participants).find((p: any) => p.name === 'Codex') as { id: string };
    const response = await fetch(url + '/api/commands', { method: 'POST', headers, body: JSON.stringify({ id: 'script', commands: [
      { type: 'create', object: object('script-note') },
      { type: 'discuss', discussion: { id: 'thread', objectId: 'script-note', message: { id: 'ask', text: '@Codex explain', mentions: [agent.id] } } },
    ] }) });
    expect(response.status).toBe(403);
    await server.idleAgentTasks();
    expect(runs).toEqual([]);
    expect(await (await fetch(url + '/api/board', { headers })).json()).toEqual(before);
  } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); }
});

it('treats a Share-link browser without a cookie as nobody, and refuses every write from it', async () => {
  const folder = await project();
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'cookieless-test', undefined, undefined, undefined, { publicOrigin: 'https://board.example.ts.net' });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { Host: 'board.example.ts.net', Origin: 'https://board.example.ts.net', 'X-Frames-Board': store.boardId };
  const local = { ...hostHeaders(server), Host: new URL(url).host };
  try {
    expect(await (await fetch(url + '/api/me', { headers })).json()).toEqual({ id: null, host: false });
    expect((await (await fetch(url + '/api/me', { headers: local })).json())).toEqual({ id: store.ownerId, host: true });
    const writes: [string, string, Record<string, string>, string][] = [
      ['POST', '/api/commands', { 'Content-Type': 'application/json' }, JSON.stringify({ id: 'w', commands: [{ type: 'create', object: object('n') }] })],
      ['POST', '/api/assets', { 'Content-Type': 'image/png', 'X-Frames-Asset-Name': 'a.png' }, 'x'],
      ['POST', '/api/cleared', { 'Content-Type': 'application/json' }, '[]'],
      ['POST', '/api/read-mentions', { 'Content-Type': 'application/json' }, '[]'],
      ['PUT', `/api/html-apps/card/1/${'a'.repeat(64)}`, {}, '{}'],
    ];
    for (const [method, path, extra, body] of writes) {
      const response = await fetch(url + path, { method, headers: { ...headers, ...extra }, body });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }
    expect((await (await fetch(url + '/api/board', { headers })).json()).objects).toEqual([]);
    expect(await readdir(join(folder, '.frames')).then(names => names.includes('assets') ? readdir(join(folder, '.frames', 'assets')) : [])).toEqual([]);
  } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); }
});

it('lets a guest with a cookie write only after joining, and lets the join itself through', async () => {
  const folder = await project();
  await writeFile(join(folder, 'index.html'), '<html></html>');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'unjoined-test', folder, undefined, undefined, { publicOrigin: 'https://board.example.ts.net' });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const guestHeaders = { Host: 'board.example.ts.net', Origin: 'https://board.example.ts.net', 'X-Frames-Board': store.boardId };
  try {
    // The cookie is issued with the page, before anyone has chosen a name.
    const visit = await fetch(url + '/', { headers: guestHeaders });
    const headers = { ...guestHeaders, Cookie: visit.cookie! };
    const me = (await (await fetch(url + '/api/me', { headers })).json()).id as string;
    expect(Object.keys(store.read().participants)).not.toContain(me);
    const json = { 'Content-Type': 'application/json' };
    const writes: [string, string, Record<string, string>, string][] = [
      ['POST', '/api/commands', json, JSON.stringify({ id: 'w', commands: [{ type: 'create', object: object('n') }] })],
      ['POST', '/api/commands', json, JSON.stringify({ id: 'w2', commands: [{ type: 'rename', participantId: me, name: 'Ana' }, { type: 'create', object: object('n') }] })],
      ['POST', '/api/assets', { 'Content-Type': 'text/markdown', 'X-Frames-Asset-Name': 'a.md' }, 'x'],
      ['POST', '/api/cleared', json, '[]'],
      ['POST', '/api/read-mentions', json, '[]'],
      ['PUT', `/api/html-apps/card/1/${'a'.repeat(64)}`, {}, '{}'],
    ];
    for (const [method, path, extra, body] of writes) {
      const response = await fetch(url + path, { method, headers: { ...headers, ...extra }, body });
      expect([method, path, response.status]).toEqual([method, path, 403]);
    }
    expect(store.read().objects).toEqual([]);
    expect(Object.keys(store.read().participants)).not.toContain(me);
    // Joining is the one write an unjoined guest can make: an image for the icon, then the name.
    const png = await fetch(url + '/api/assets', { method: 'POST', headers: { ...headers, 'Content-Type': 'image/png', 'X-Frames-Asset-Name': 'a.png' }, body: 'x' });
    expect(png.status).toBe(201);
    const join = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, ...json }, body: JSON.stringify({ id: 'join', commands: [{ type: 'rename', participantId: me, name: 'Ana' }] }) });
    expect(join.status).toBe(200);
    expect(must(store.read().participants[me], 'store.read().participants[me]').name).toBe('Ana');
    const saved = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, ...json }, body: JSON.stringify({ id: 'after', commands: [{ type: 'create', object: object('n') }] }) });
    expect(saved.status).toBe(200);
    expect((await fetch(url + '/api/cleared', { method: 'POST', headers: { ...headers, ...json }, body: '[]' })).status).toBe(200);
  } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); }
});
