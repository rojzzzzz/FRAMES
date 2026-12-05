import { expect, it } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectAgents } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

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
    expect(runs[0].request.from).toBe(board.participants[guest.id].name);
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
