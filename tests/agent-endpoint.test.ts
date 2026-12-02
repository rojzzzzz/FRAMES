import { afterEach, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFile, stat, unlink } from 'node:fs/promises';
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
  expect(tools.map((tool: any) => tool.name)).toEqual(['board_info', 'board_outline', 'read_objects', 'search_board', 'apply_changes']);
  expect(tools.find((tool: any) => tool.name === 'apply_changes').inputSchema).toMatchObject({ type: 'object', required: ['basedOn', 'commands'] });
});

it('ignores a task ID on a browser save, so only agents add changes to a task', async () => {
  const board = await openBoard();

  await fetch(board.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'browser-save', taskId: 'task-7', commands: [{ type: 'create', object: object() }] }) });

  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(saved.history[0]).not.toHaveProperty('taskId');
});

const readTool = (board: Awaited<ReturnType<typeof openBoard>>, tool: string, args = {}) =>
  callTool(board, 'Planner', { requestId: 'read-board', tool, arguments: args });

it('describes the current board and agent without changing the revision', async () => {
  const board = await openBoard();
  const saved = await (await fetch(board.url + 'api/board')).json();
  const info = await readTool(board, 'board_info');
  expect(info).toEqual({
    status: 200,
    body: {
      boardId: saved.id, title: saved.title, revision: 0, hint: 'rev 0 · 0 objects · 0 sections',
      you: { participantId: expect.stringMatching(/^agent-/), name: 'Planner' },
      limits: { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100000, readPageBytes: 2000000, writeItems: 500 },
    },
  });
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(0);
});

async function createBoardObjects(board: Awaited<ReturnType<typeof openBoard>>, objects: ReturnType<typeof object>[]) {
  const result = await callTool(board, 'Planner', {
    requestId: crypto.randomUUID(), tool: 'apply_changes',
    arguments: { basedOn: 0, commands: objects.map(item => ({ type: 'create', object: item })) },
  });
  expect(result.status).toBe(200);
  return result.body.revision;
}

it('pages a large outline and rejects its continuation after a board edit', async () => {
  const board = await openBoard();
  await createBoardObjects(board, Array.from({ length: 201 }, (_, i) => ({
    ...object(`note-${i}`), content: { text: `Note ${i}\nMore detail` },
  })));

  const first = await readTool(board, 'board_outline');
  expect(first.status).toBe(200);
  expect(first.body.entries).toHaveLength(200);
  expect(first.body.entries[0]).toEqual({ id: 'note-0', type: 'note', title: 'Note 0', parent: null });
  expect(first.body.revision).toBe(1);

  const cursor = first.body.next;
  const last = await readTool(board, 'board_outline', { cursor });
  expect(last).toEqual({
    status: 200,
    body: { revision: 1, entries: [{ id: 'note-200', type: 'note', title: 'Note 200', parent: null }] },
  });
  await createBoardObjects(board, [object('later')]);
  const stale = await readTool(board, 'board_outline', { cursor });
  expect(stale.status).toBe(409);
  expect(stale.body.error.code).toBe('stale_cursor');
});

it('reads complete records in requested order and identifies unknown and removed IDs', async () => {
  const board = await openBoard();
  await createBoardObjects(board, [object('first'), object('second'), object('removed')]);
  const result = await readTool(board, 'read_objects', { ids: ['second', 'first'] });
  expect(result.status).toBe(200);
  expect(result.body.revision).toBe(1);
  expect(result.body.items).toMatchObject([
    { ...object('second'), revision: 1, versions: { text: 1 }, provenance: { createdBy: expect.stringMatching(/^agent-/) } },
    { ...object('first'), revision: 1 },
  ]);

  const removed = await callTool(board, 'Planner', {
    requestId: 'remove-note', tool: 'apply_changes',
    arguments: { basedOn: 1, commands: [{ type: 'delete', objectId: 'removed', incarnation: 1, expected: 1 }] },
  });
  expect(removed.status).toBe(200);
  const missing = await readTool(board, 'read_objects', { ids: ['first', 'unknown', 'removed'] });
  expect(missing.status).toBe(404);
  expect(missing.body.error).toMatchObject({ code: 'not_found', details: { ids: ['unknown', 'removed'], removedAt: { removed: 2 } } });
});

it('finds literal case-insensitive matches in notes and beyond the document read cap', async () => {
  const board = await openBoard();
  const source = 'a'.repeat(100_010) + '\nA [SHIP] checklist';
  const upload = await fetch(board.url + 'api/assets', {
    method: 'POST', headers: { 'Content-Type': 'text/markdown', 'X-Frames-Asset-Name': 'release.md' }, body: source,
  });
  expect(upload.status).toBe(201);
  const asset = await upload.json();
  const saved = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'seed-search', commands: [
        { type: 'asset', asset },
        { type: 'create', object: { ...object('note'), content: { text: 'A [Ship] note' } } },
        { type: 'create', object: { ...object('release', 'document'), content: { text: '', assetId: asset.id, images: {} } } },
      ],
    }),
  });
  expect(saved.status).toBe(200);
  const first = await readTool(board, 'search_board', { query: '[ship]', limit: 1 });
  expect(first.status).toBe(200);
  expect(first.body.entries).toEqual([{ id: 'note', type: 'note', parent: null, title: 'A [Ship] note', match: 'A [Ship] note' }]);
  const last = await readTool(board, 'search_board', { query: '[ship]', cursor: first.body.next });
  expect(last.body.revision).toBe(1);
  expect(last.body.entries).toMatchObject([{ id: 'release', type: 'document', title: 'release.md', match: expect.stringContaining('[SHIP]') }]);
  expect(last.body.entries[0].match.length).toBeLessThanOrEqual(200);

  const read = await readTool(board, 'read_objects', { ids: ['release'] });
  expect(read.body.items[0]).toMatchObject({ asset: { id: asset.id, name: 'release.md' }, source: 'a'.repeat(100_000), truncated: true });
});

it('pages large object records at the byte limit without dropping requested IDs', async () => {
  const board = await openBoard();
  const ids = ['large-1', 'large-2', 'large-3', 'large-4'];
  for (const id of ids) {
    await createBoardObjects(board, [{ ...object(id), content: { text: '界'.repeat(180_000) } }]);
  }
  const first = await readTool(board, 'read_objects', { ids });
  expect(first.status).toBe(200);
  expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(ids.slice(0, 3));
  expect(Buffer.byteLength(JSON.stringify(first.body))).toBeLessThanOrEqual(2_000_000);
  const last = await readTool(board, 'read_objects', { ids, cursor: first.body.next });
  expect(last.body.items.map((item: { id: string }) => item.id)).toEqual(ids.slice(3));
  expect(last.body.revision).toBe(first.body.revision);
  expect(last.body.next).toBeUndefined();
});

it('lists descendants and their connectors inside a section', async () => {
  const board = await openBoard();
  await createBoardObjects(board, [
    object('section', 'section'),
    { ...object('group', 'group'), parent: 'section' },
    { ...object('inside'), parent: 'group' },
    { ...object('peer'), parent: 'section' },
    object('outside'),
  ]);
  const connected = await callTool(board, 'Planner', {
    requestId: 'wire-notes', tool: 'apply_changes',
    arguments: {
      basedOn: 1,
      commands: ['peer', 'outside'].map(target => ({
        type: 'connect', connection: {
          id: `wire-${target}`, label: 'Roadmap', style: { stroke: '#222222', arrow: 'end' },
          ends: { source: { objectId: 'inside', handle: 'right' }, target: { objectId: target, handle: 'left' } },
        },
      })),
    },
  });
  expect(connected.status).toBe(200);
  const outline = await readTool(board, 'board_outline', { within: 'section' });
  expect(outline.body.entries.map((item: { id: string }) => item.id)).toEqual(['group', 'inside', 'peer', 'wire-peer']);
  expect(outline.body.entries.at(-1)).toEqual({ id: 'wire-peer', type: 'connector', title: 'Roadmap', from: 'inside', to: 'peer' });
  const read = await readTool(board, 'read_objects', { ids: ['wire-peer'] });
  expect(read.body.items[0]).toMatchObject({ id: 'wire-peer', label: 'Roadmap', revision: 2, versions: { label: 2 } });
});

it('accepts queries containing up to 200 Unicode characters', async () => {
  const board = await openBoard();
  const query = '🚀'.repeat(150);
  await createBoardObjects(board, [{ ...object('launch'), content: { text: '界'.repeat(75) + query + '界'.repeat(75) } }]);
  const result = await readTool(board, 'search_board', { query });
  expect(result.status).toBe(200);
  expect(result.body.entries[0].match).toBe('界'.repeat(25) + query + '界'.repeat(25));
});

it('reports unavailable document source while searching the rest of the board', async () => {
  const board = await openBoard();
  const upload = await fetch(board.url + 'api/assets', {
    method: 'POST', headers: { 'Content-Type': 'text/markdown', 'X-Frames-Asset-Name': 'release.md' }, body: 'Checklist',
  });
  expect(upload.status).toBe(201);
  const asset = await upload.json();
  const saved = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'seed-damaged-board', commands: [
        { type: 'asset', asset },
        { type: 'create', object: { ...object('doc', 'document'), content: { text: '', assetId: asset.id, images: {} } } },
        { type: 'create', object: { ...object('note'), content: { text: 'Checklist' } } },
      ],
    }),
  });
  expect(saved.status).toBe(200);
  await unlink(join(board.folder, '.frames', 'assets', `${asset.id}.md`));

  const searched = await readTool(board, 'search_board', { query: 'Checklist' });
  expect(searched.status).toBe(200);
  expect(searched.body.entries.map((item: { id: string }) => item.id)).toEqual(['note']);
  const read = await readTool(board, 'read_objects', { ids: ['doc'] });
  expect(read.status).toBe(404);
  expect(read.body.error).toMatchObject({ code: 'file_not_found', details: { id: 'doc', assetId: asset.id } });
});
