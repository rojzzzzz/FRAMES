import { afterEach, expect, it } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { connectAgents } from '../src/server/agent-sessions';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, hostHeaders, project } from './helpers';

const publicOrigin = 'https://board.example.ts.net';
const guest = { Host: 'board.example.ts.net', Origin: publicOrigin, 'X-Forwarded-For': '203.0.113.7' };
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

async function send(url: string, options: { method?: string; headers?: Record<string, string>; body?: string | undefined } = {}) {
  const headers = options.body === undefined ? options.headers : { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) };
  const req = request(url, { ...options, headers });
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response; const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  return { status: res.statusCode, body: text ? JSON.parse(text) : undefined };
}

async function host() {
  const folder = await project();
  const adapter = connectAgents({ Codex: { async open() { return { async run() { return { status: 'completed', explanation: 'Done.' }; } }; } } });
  const server = createBoardServer(await ProjectStore.open(folder), 'host-test', folder, 'secret', adapter, { publicOrigin });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stop = async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); };
  const bare = { Host: new URL(url).host };
  return { url, server, bare, local: { ...bare, ...hostHeaders(server) } };
}

it('requires a browser credential for local settings and board writes, even with an agent credential', async () => {
  const { url, bare } = await host();
  const board = (await send(url + '/api/board', { headers: bare })).body;
  const headers = { ...bare, Origin: url, 'X-Frames-Board': board.id, 'Content-Type': 'application/json' };
  const change = (path: string, method: string, body: unknown, extra: Record<string, string> = {}) =>
    send(url + path, { method, headers: { ...headers, ...extra }, body: JSON.stringify(body) });

  for (const extra of [{}, { Authorization: 'Bearer secret' }, { 'X-Frames-Host': 'invalid' }]) {
    expect((await change('/api/agent-settings', 'PUT', { agents: [] }, extra)).status).toBe(403);
    expect((await change('/api/commands', 'POST', { id: 'local-write', commands: [{ type: 'discuss', discussion: {
      id: 'thread', objectId: null, message: { id: 'local-message', text: 'Hello.', mentions: [] },
    } }] }, extra)).status).toBe(403);
    expect((await send(url + '/api/me', { headers: { ...headers, ...extra } })).body).toEqual({ id: null, host: false });
  }
  expect((await send(url + '/api/board', { headers: bare })).body).toEqual(board);
});

const linkCode = (link: string) => new URLSearchParams(new URL(link).hash.slice(1)).get('host')!;
const usedUp = { error: 'Press Enter in the FRAMES terminal, then open the new link.' };

// A browser keeps the address it was opened with in its history, where an agent's command can read it.
it('takes each host link once, for a credential that was never in an address', async () => {
  const { url, server, bare } = await host();
  const link = server.hostLink(url + '/');
  const exchange = () => send(url + '/api/host-session', { method: 'POST', headers: { ...bare, Origin: url, 'X-Frames-Link': linkCode(link) } });
  const asHost = async (credential: string) => (await send(url + '/api/me', { headers: { ...bare, 'X-Frames-Host': credential } })).body.host;

  expect(await asHost(linkCode(link))).toBe(false);
  const first = await exchange();
  expect(first.status).toBe(200);
  expect(await asHost(first.body.credential)).toBe(true);
  expect(link).not.toContain(first.body.credential);
  expect(await exchange()).toEqual({ status: 403, body: usedUp });
  expect(server.hostLink(url + '/')).not.toBe(link);
});

it('keeps a host link unused when another page or a Share-link request tries it', async () => {
  const { url, server, bare } = await host();
  const code = linkCode(server.hostLink(url + '/'));
  const exchange = (headers: Record<string, string>) => send(url + '/api/host-session', { method: 'POST', headers: { ...headers, 'X-Frames-Link': code } });

  expect((await exchange({ ...bare, Origin: 'https://evil.example' })).status).toBe(403);
  expect((await exchange(guest)).status).toBe(403);
  expect((await exchange({ ...bare, Origin: url, 'X-Forwarded-For': '203.0.113.7' })).status).toBe(403);
  expect((await exchange({ ...bare, Origin: url })).status).toBe(200);
});

it('keeps direct task dispatch for the host even when the agent credential can list tools', async () => {
  const { url, bare, local } = await host();
  const change = (headers: Record<string, string>) => send(url + '/api/agent/tasks', {
    method: 'POST', headers: { ...headers, Authorization: 'Bearer secret' }, body: '{}',
  });
  expect((await change(bare)).body).toEqual({ error: { code: 'host_required', message: 'Only the host can dispatch agent tasks directly.' } });
  expect((await change(local)).status).toBe(400);
});

it('tells the browser on the local address that it is the host, and a Share-link guest that it is not', async () => {
  const { url, local } = await host();

  expect((await send(url + '/api/me', { headers: local })).body.host).toBe(true);
  expect((await send(url + '/api/me', { headers: guest })).body.host).toBe(false);
});

it('shows the host which agents collaborators can mention', async () => {
  const { url, local } = await host();

  const response = await send(url + '/api/agent-settings', { headers: local });

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ agents: [{ name: 'Codex' }] });
});

it('keeps agent settings from a Share-link guest, even one who forges the local address or forces a change', async () => {
  const { url, local } = await host();
  const forged = { ...guest, Host: local.Host, Origin: url };

  expect((await send(url + '/api/me', { headers: forged })).body.host).toBe(false);
  for (const headers of [guest, forged]) {
    for (const method of ['GET', 'PUT', 'POST', 'PATCH', 'DELETE']) {
      const response = await send(url + '/api/agent-settings', { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{"agents":[]}' });
      expect(response.status, `${method} ${headers.Host}`).toBe(403);
      expect(response.body).toEqual({ error: 'Only the host can manage agents.' });
    }
  }
  expect((await send(url + '/api/agent-settings', { headers: local })).body).toEqual({ agents: [{ name: 'Codex' }] });
});

it('tells a Share-link guest what each address is for when it is the host’s alone', async () => {
  const { url } = await host();
  expect((await send(url + '/api/export', { headers: guest })).body).toEqual({ error: 'Only the host can export the board.' });
  expect((await send(url + '/api/health', { headers: guest })).body).toEqual({ error: 'Only the host can read the host log.' });
});

it('refuses a save from a Share-link guest who forges the local address, so it is never credited to the host', async () => {
  const { url, local } = await host();
  const forged = { ...guest, Host: local.Host, Origin: url, 'Content-Type': 'application/json' };
  const before = (await send(url + '/api/board', { headers: local })).body;

  const response = await send(url + '/api/commands', { method: 'POST', headers: forged, body: JSON.stringify({ id: 'script', commands: [{ type: 'rename', participantId: before.ownerId, name: 'Impostor' }] }) });

  expect(response.status).toBe(403);
  expect((await send(url + '/api/board', { headers: local })).body).toEqual(before);
});

it('keeps agent tools from a Share-link guest who forges the local address, even with the agent secret', async () => {
  const { url, local } = await host();

  const response = await send(url + '/api/agent/tools', { headers: { ...guest, Host: local.Host, Authorization: 'Bearer secret' } });

  expect(response.status).toBe(403);
  expect((await send(url + '/api/agent/tools', { headers: { ...local, Authorization: 'Bearer secret' } })).status).toBe(200);
});

it('refuses forwarded requests when the board is not shared', async () => {
  const folder = await project();
  const server = createBoardServer(await ProjectStore.open(folder), 'unshared-test', folder);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stop = async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); };

  expect((await send(url + '/api/board', { headers: { Host: new URL(url).host, 'X-Forwarded-For': '203.0.113.7' } })).status).toBe(403);
  expect((await send(url + '/api/board', { headers: { Host: new URL(url).host } })).status).toBe(200);
});

it('refuses agent setting changes that another page in the host browser sends to the local address', async () => {
  const { url, local } = await host();
  const boardId = (await send(url + '/api/board', { headers: local })).body.id;
  const change = (headers: Record<string, string>) => send(url + '/api/agent-settings', { method: 'PUT', headers: { ...local, 'Content-Type': 'application/json', ...headers }, body: '{"agents":[]}' });

  for (const headers of <Record<string, string>[]>[{ Origin: 'https://evil.example', 'X-Frames-Board': boardId }, { 'X-Frames-Board': boardId }, { Origin: url }, { Origin: url, 'X-Frames-Board': 'another-board' }]) {
    const response = await change(headers);
    expect(response.status, JSON.stringify(headers)).toBe(403);
    expect(response.body).toEqual({ error: headers['Origin'] === 'https://evil.example' ? 'Only the host can manage agents.' : 'Changes must come from this board.' });
  }
  expect((await change({ Origin: url, 'X-Frames-Board': boardId })).status).toBe(405);
});

it('starts no sandbox check for another page in the host browser, and only for a GET from the board', async () => {
  const folder = await project();
  const checked: string[] = [];
  const settings = { read: async () => ({ agents: [] }), update: async () => ({ agents: [] }), check: async (id: string) => { checked.push(id); return {}; } };
  const adapter = { ...connectAgents({ Codex: { async open() { return { async run() { return { status: 'completed', explanation: 'Done.' }; } }; } } }), settings };
  const server = createBoardServer(await ProjectStore.open(folder), 'check-test', folder, 'secret', adapter as never, { publicOrigin });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stop = async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); };
  const local = { Host: new URL(url).host, ...hostHeaders(server) };
  const boardId = (await send(url + '/api/board', { headers: local })).body.id;
  const check = (headers: Record<string, string>, method = 'GET') => send(url + '/api/agent-settings/check?agent=codex', { method, headers: { ...local, ...headers } });

  for (const headers of <Record<string, string>[]>[{ Origin: 'https://evil.example', 'X-Frames-Board': boardId }, { Origin: 'https://evil.example' }, {}, { 'X-Frames-Board': 'another-board' }]) {
    expect((await check(headers)).status, JSON.stringify(headers)).toBe(403);
  }
  expect((await check({ Origin: url, 'X-Frames-Board': boardId }, 'POST')).status).toBe(405);
  expect(checked).toEqual([]);

  expect((await check({ 'X-Frames-Board': boardId })).status).toBe(200);
  expect(checked).toEqual(['codex']);
});
