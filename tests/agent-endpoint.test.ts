import { afterEach, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { agentSecret } from '../src/server/agent-secret';
import { launch } from '../src/server/host';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

const hosts: { stop: () => Promise<void> }[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop();
  for (const folder of folders.splice(0)) await cleanup(folder);
});
/** A board server like the one `frames` starts, without the host lock, so these tests do not depend on Windows lock timing. */
async function openBoard() {
  const folder = await project('Agent project ');
  folders.push(folder);
  const secret = await agentSecret(folder);
  const server = createBoardServer(await ProjectStore.open(folder), 'agent-test-host', join(folder, 'client'), secret);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  hosts.push({ stop: async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; } });
  return { folder, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, secret };
}

it('refuses agent calls without the board secret', async () => {
  const { url, secret } = await openBoard();
  const call = { requestId: 'r1', tool: 'apply_changes', arguments: { basedOn: 0, commands: [] } };

  for (const authorization of [undefined, 'Bearer wrong-secret', secret]) {
    const response = await fetch(url + 'api/agent/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Frames-Agent': 'Planner', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(call),
    });
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('unauthorized');
  }
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

async function callTool(board: { url: string; secret: string }, agent: string, body: object) {
  const response = await fetch(board.url + 'api/agent/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${board.secret}`, 'X-Frames-Agent': encodeURIComponent(agent) },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

it('records an agent edit under the agent name, with its request and task', async () => {
  const board = await openBoard();

  const first = await callTool(board, 'Planner é', { requestId: 'agent-request-1', taskId: 'task-7', tool: 'apply_changes', arguments: { basedOn: 0, commands: [{ type: 'create', object: object('agent-note') }] } });
  const second = await callTool(board, 'Planner é', { requestId: 'agent-request-2', tool: 'apply_changes', arguments: { basedOn: 1, commands: [{ type: 'create', object: object('agent-note-2') }] } });

  expect(first).toEqual({ status: 200, body: { revision: 1 } });
  expect(second).toEqual({ status: 200, body: { revision: 2 } });
  const saved = await (await fetch(board.url + 'api/board')).json();
  const agents = Object.values(saved.participants).filter((actor: any) => actor.kind === 'agent') as any[];
  expect(agents.map(actor => actor.name)).toEqual(['Planner é']);
  expect(saved.history.map(({ id, actorId, taskId }: any) => ({ id, actorId, taskId }))).toEqual([
    { id: 'agent-request-1', actorId: agents[0].id, taskId: 'task-7' },
    { id: 'agent-request-2', actorId: agents[0].id, taskId: undefined },
  ]);
  expect(saved.objects.find((item: any) => item.id === 'agent-note').provenance.createdBy).toBe(agents[0].id);
});

it('gives an agent a marked name when a person already uses that name', async () => {
  const board = await openBoard();
  const host = (await (await fetch(board.url + 'api/board')).json()).ownerId;
  await fetch(board.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'rename-host', commands: [{ type: 'rename', participantId: host, name: 'Planner' }] }) });

  const result = await callTool(board, 'planner', { requestId: 'agent-request', tool: 'apply_changes', arguments: { basedOn: 1, commands: [{ type: 'create', object: object() }] } });

  expect(result.status).toBe(200);
  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(Object.values(saved.participants).map((actor: any) => [actor.name, actor.kind])).toEqual([['Planner', 'human'], ['planner (agent)', 'agent']]);
});

it('returns the original result when an agent retries a call, without repeating it', async () => {
  const board = await openBoard();
  const call = { requestId: 'retried', tool: 'apply_changes', arguments: { basedOn: 0, commands: [{ type: 'create', object: object('once') }] } };

  const first = await callTool(board, 'Planner', call);
  const again = await callTool(board, 'Planner', call);
  const other = await callTool(board, 'Reviewer', call);

  expect(again).toEqual(first);
  expect(other.body.error.code).toBe('request_conflict');
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(1);
});

it('keeps one owner-only, git-ignored agent secret across restarts', async () => {
  const folder = await project('Agent project ');
  folders.push(folder);
  const first = await launch(folder, { noOpen: true });
  const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
  await first.stop();
  hosts.push(await launch(folder, { noOpen: true }));
  const board = { folder, secret };

  const file = join(board.folder, '.frames', 'agent-secret');
  expect((await readFile(file, 'utf8')).trim()).toBe(board.secret);
  expect((await readFile(join(board.folder, '.frames', '.gitignore'), 'utf8')).split(/\r?\n/)).toEqual(expect.arrayContaining(['agent-secret', 'server.lock']));
  if (process.platform === 'win32') {
    const { stdout } = await promisify(execFile)('icacls', [file]);
    const entries = stdout.split(/\r?\n/).map(line => line.replace(file, '').trim()).filter(line => line.includes(':('));
    expect(entries).toEqual([`${process.env.USERDOMAIN}\\${process.env.USERNAME}:(F)`]);
  } else {
    expect((await stat(file)).mode & 0o077).toBe(0);
  }
});

it('lists the tools an agent can call', async () => {
  const board = await openBoard();

  const response = await fetch(board.url + 'api/agent/tools', { headers: { Authorization: `Bearer ${board.secret}` } });

  expect(response.status).toBe(200);
  const { tools } = await response.json();
  expect(tools.map((tool: any) => tool.name)).toEqual(['apply_changes']);
  expect(tools[0].inputSchema).toMatchObject({ type: 'object', required: ['basedOn', 'commands'] });
});

it('ignores a task ID on a browser save, so only agents add changes to a task', async () => {
  const board = await openBoard();

  await fetch(board.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'browser-save', taskId: 'task-7', commands: [{ type: 'create', object: object() }] }) });

  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(saved.history[0]).not.toHaveProperty('taskId');
});
