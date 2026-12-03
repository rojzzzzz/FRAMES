import { expect, it } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

async function fetch(url: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const req = request(url, options);
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response; const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  return { status: res.statusCode, json: async () => JSON.parse(Buffer.concat(chunks).toString()) };
}

it('lets a public participant save and catch up, without exposing host files or agent tools', async () => {
  const folder = await project();
  const sharing = { publicOrigin: 'https://board.example.ts.net' };
  const server = createBoardServer(await ProjectStore.open(folder), 'public-test', undefined, 'test-secret', undefined, sharing);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}`;
  const headers = { Host: 'board.example.ts.net', Origin: sharing.publicOrigin };
  try {
    const response = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'remote', commands: [{ type: 'create', object: object('remote-note') }] }) });
    expect(response.status).toBe(200);
    expect((await (await fetch(url + '/api/board', { headers })).json()).objects[0].id).toBe('remote-note');
    expect((await fetch(url + '/api/agent/tools', { headers: { ...headers, Authorization: 'Bearer test-secret' } })).status).toBe(403);
    for (const path of ['/.frames/agent-secret', '/README.md', '/%2e%2e%2fpackage.json']) expect((await fetch(url + path, { headers })).status).toBe(404);
    expect((await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, Origin: 'https://other.example', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect((await fetch(url + '/api/board', { headers: { Host: 'other.example', 'X-Forwarded-Host': 'board.example.ts.net' } })).status).toBe(403);
  } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await cleanup(folder); }
});
