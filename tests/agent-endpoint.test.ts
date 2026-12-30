import { afterEach, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { agentSecret } from '../src/server/agent-secret';
import { launch } from '../src/server/host';
import { createBoardServer } from '../src/server/http';
import { agentReviews } from '../src/domain/agent-review';
import { ProjectStore } from '../src/server/store';
import type { AgentAdapter } from '../src/server/agent-sessions';
import { hostHeaders, must, cleanup, enableAgents, object, project  } from './helpers';

const hosts: { stop: () => Promise<void> }[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop();
  for (const folder of folders.splice(0)) await cleanup(folder);
});
/** A board server like the one `frames` starts, without the host lock, so these tests do not depend on Windows lock timing. */
async function openBoard(adapter?: AgentAdapter) {
  const folder = await project('Agent project ');
  folders.push(folder);
  const secret = await agentSecret(folder);
  const server = createBoardServer(await ProjectStore.open(folder), 'agent-test-host', join(folder, 'client'), secret, adapter);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  hosts.push({ stop: async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; } });
  return { folder, headers: hostHeaders(server), url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, secret };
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

it('agent-created annotation text grows to fit instead of retaining a clipped 130 by 48 box', async () => {
  const host = await openBoard();
  const added = await callTool(host, 'Annotator', { requestId: 'label', tool: 'add_objects', arguments: {
    basedOn: 0, objects: [{ ref: 'label', type: 'text', text: 'Highest peak', x: 100, y: 100, width: 130, height: 48, style: { textSize: 18, textStyle: 'bold' } }],
  } });
  expect(added.status).toBe(200);
  const label = added.body.created.label as string;
  const read = await callTool(host, 'Annotator', { requestId: 'read-label', tool: 'read_objects', arguments: { ids: [label] } });
  expect(read.body.items[0]).toMatchObject({ content: { text: 'Highest peak' }, geometry: { x: 100, y: 100, width: 130 }, style: { textSize: 18, textStyle: 'bold' } });
  expect(read.body.items[0].geometry.height).toBeGreaterThanOrEqual(91);
});

it('diagram layout leaves space for text after it grows', async () => {
  const host = await openBoard();
  const added = await callTool(host, 'Annotator', { requestId: 'diagram-text', tool: 'create_diagram', arguments: {
    basedOn: 0, direction: 'down', edges: [{ from: 'first', to: 'next' }], nodes: [
      { ref: 'first', type: 'text', text: 'Highest peak in the photograph', width: 130, height: 48, style: { textSize: 18, textStyle: 'bold' } },
      { ref: 'next', type: 'text', text: 'Next feature', width: 130, height: 48 },
    ],
  } });
  expect(added.status).toBe(200);
  const read = await callTool(host, 'Annotator', { requestId: 'read-diagram-text', tool: 'read_objects', arguments: { ids: [added.body.created.first, added.body.created.next] } });
  const [first, next] = read.body.items;
  expect(next.geometry.y).toBeGreaterThanOrEqual(first.geometry.y + first.geometry.height + 72);
});

it('agent text widens for a glyph larger than the requested box and rejects text beyond board limits atomically', async () => {
  const host = await openBoard();
  const added = await callTool(host, 'Annotator', { requestId: 'wide-glyph', tool: 'add_objects', arguments: {
    basedOn: 0, objects: [{ ref: 'label', type: 'text', text: 'Ｗ', x: 100, y: 100, width: 64, height: 48, style: { textSize: 96 } }],
  } });
  expect(added.status).toBe(200);
  const read = await callTool(host, 'Annotator', { requestId: 'read-glyph', tool: 'read_objects', arguments: { ids: [added.body.created.label] } });
  expect(read.body.items[0].geometry.width).toBeGreaterThanOrEqual(122);
  const refused = await callTool(host, 'Annotator', { requestId: 'too-tall', tool: 'add_objects', arguments: {
    basedOn: read.body.revision, objects: [{ type: 'text', text: 'W\n'.repeat(1000), x: 0, y: 0, width: 64, height: 48, style: { textSize: 96 } }],
  } });
  expect(refused.status).toBe(413);
  expect(refused.body.error.message).toBe('Text does not fit within an 8192-pixel-tall text box. Widen the box, reduce the text size or shorten the text.');
  const current = await callTool(host, 'Annotator', { requestId: 'check-refusal', tool: 'board_info', arguments: {} });
  expect(current.body.revision).toBe(read.body.revision);
});

async function reactionBoard() {
  const board = await openBoard();
  await callTool(board, 'Planner', { requestId: 'join', tool: 'apply_changes', arguments: {
    basedOn: 0, commands: [{ type: 'create', object: object('origin') }],
  } });
  const saved = await (await fetch(board.url + 'api/board')).json();
  const agent = saved.objects[0].provenance.createdBy as string;
  const response = await fetch(board.url + 'api/commands', { method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({
    id: 'discussions', commands: [
      { type: 'discuss', discussion: { id: 'ours', objectId: null, message: { id: 'ask', text: '@Planner we shipped', mentions: [agent] } } },
      { type: 'reply', discussionId: 'ours', message: { id: 'joke', text: 'A joke', mentions: [] } },
      { type: 'discuss', discussion: { id: 'elsewhere', objectId: 'origin', message: { id: 'other', text: 'Another discussion', mentions: [] } } },
    ],
  }) });
  expect(response.status).toBe(200);
  return { ...board, agent };
}

it('lets a mentioned agent add and remove its own reaction in that discussion, with replayable attribution', async () => {
  const board = await reactionBoard();
  const read = async () => (await (await fetch(board.url + 'api/board')).json());
  const before = await read();
  const call = { requestId: 'laugh', tool: 'react', arguments: { basedOn: before.revision, taskId: 'ask', messageId: 'joke', emoji: '😂', active: true } };
  const added = await callTool(board, 'Planner', call);
  expect(added.status).toBe(200);
  expect(await callTool(board, 'Planner', call)).toEqual(added);
  const saved = await read();
  expect(saved.discussions[0].messages[1].reactions).toEqual([{ emoji: '😂', participantIds: [board.agent] }]);
  expect(saved.history.at(-1)).toMatchObject({ actorId: board.agent, taskId: 'ask', effects: [{ target: 'reaction', discussionId: 'ours', messageId: 'joke', participantId: board.agent, emoji: '😂' }] });
  expect((await callTool(board, 'Planner', { ...call, requestId: 'unlaugh', arguments: { ...call.arguments, basedOn: saved.revision, active: false } })).status).toBe(200);
  expect((await read()).discussions[0].messages[1].reactions).toBeUndefined();
});

it('refuses reactions outside the saved human mention, including borrowed tasks and raw commands', async () => {
  const board = await reactionBoard();
  const before = await (await fetch(board.url + 'api/board')).json();
  for (const [agent, taskId, messageId] of [
    ['Planner', 'ask', 'other'], ['Planner', undefined, 'joke'], ['Planner', 'missing', 'joke'],
    ['Planner', 'joke', 'joke'], ['Planner', 'other', 'other'], ['Reviewer', 'ask', 'joke'],
    ['Planner', 'ask', 'missing'],
  ] as const) {
    const result = await callTool(board, agent, { requestId: crypto.randomUUID(), taskId, tool: 'react', arguments: { basedOn: before.revision, messageId, emoji: '😂', active: true } });
    expect(result).toEqual({ status: 403, body: { error: { code: 'reaction_refused', message: 'React only to messages in the discussion of a saved human mention addressed to you. Send that mention’s taskId.' } } });
  }
  const raw = await callTool(board, 'Planner', { requestId: 'raw-reaction', taskId: 'ask', tool: 'apply_changes', arguments: {
    basedOn: before.revision, commands: [{ type: 'react', messageId: 'other', emoji: '😂', participantId: board.agent, active: true }],
  } });
  expect(raw.status).toBe(400);
  expect(await (await fetch(board.url + 'api/board')).json()).toEqual(before);
});

it('lets an agent celebrate a shipped message with 🎉 without changing another participant’s reaction', async () => {
  const board = await reactionBoard();
  const { id: human } = await (await fetch(board.url + 'api/me', { headers: board.headers })).json();
  await fetch(board.url + 'api/commands', { method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({
    id: 'human-celebration', commands: [{ type: 'react', messageId: 'ask', participantId: human, emoji: '🎉', active: true }],
  }) });
  const before = await (await fetch(board.url + 'api/board')).json();
  expect(before.discussions[0].messages[0].reactions).toEqual([{ emoji: '🎉', participantIds: [human] }]);
  const call = { requestId: 'celebrate', taskId: 'ask', tool: 'react', arguments: { basedOn: before.revision, messageId: 'ask', emoji: '🎉', active: true } };
  expect((await callTool(board, 'Planner', call)).status).toBe(200);
  const added = await (await fetch(board.url + 'api/board')).json();
  expect(added.discussions[0].messages[0].reactions).toEqual([{ emoji: '🎉', participantIds: [human, board.agent] }]);
  expect((await callTool(board, 'Planner', { ...call, requestId: 'remove-celebration', arguments: { ...call.arguments, basedOn: added.revision, active: false } })).status).toBe(200);
  expect((await (await fetch(board.url + 'api/board')).json()).discussions[0].messages[0].reactions).toEqual([{ emoji: '🎉', participantIds: [human] }]);
});

it('serves voice advice to react when it fits, with the mention task and a deliberate add or removal', async () => {
  const board = await openBoard();
  const result = await callTool(board, 'Planner', { requestId: 'voice', tool: 'read_guide', arguments: { name: 'voice' } });
  expect(result.status).toBe(200);
  for (const text of [
    'React when it fits: 😂 on a joke or 🎉 on “we shipped”.',
    'Use `react` with the message ID, emoji, `active: true`, current `basedOn` and the mention’s `taskId`.',
    'Use `active: false` to remove your own reaction.',
    'Only react in the discussion that mentioned you.',
    'FRAMES never chooses or adds a reaction on your behalf.',
  ]) expect(result.body.content).toContain(text);
});

it('saves a fake agent’s celebratory answer without reacting on its behalf', async () => {
  const board = await openBoard({ agents: ['Planner'], async open() {
    return { async run() { return { status: 'completed', explanation: '🎉 We shipped!' }; } };
  } });
  await expect.poll(async () => Object.values((await (await fetch(board.url + 'api/board')).json()).participants).some((item: any) => item.kind === 'agent')).toBe(true);
  const before = await (await fetch(board.url + 'api/board')).json();
  const agent = Object.values(before.participants).find((item: any) => item.kind === 'agent') as { id: string };
  const response = await fetch(board.url + 'api/commands', { method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({
    id: 'mention', commands: [{ type: 'discuss', discussion: { id: 'launch', objectId: null, message: { id: 'shipped', text: '@Planner we shipped', mentions: [agent.id] } } }],
  }) });
  expect(response.status).toBe(200);
  await expect.poll(async () => (await (await fetch(board.url + 'api/board')).json()).discussions[0].messages.map((message: any) => message.text)).toEqual(['@Planner we shipped', '🎉 We shipped!']);
  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(saved.discussions[0].messages.every((message: any) => message.reactions === undefined)).toBe(true);
  expect(saved.history.flatMap((entry: any) => entry.effects).some((effect: any) => effect.target === 'reaction')).toBe(false);
});

it('returns a structured HTTP error when an agent write cannot save', async () => {
  const board = await openBoard();
  const file = join(board.folder, '.frames', 'board.json');
  await rename(file, file + '.backup');
  await mkdir(file);

  const result = await callTool(board, 'Planner', {
    requestId: 'failed-save', tool: 'add_objects',
    arguments: { basedOn: 0, objects: [{ type: 'note', text: 'Unsaved', x: 40, y: 40 }] },
  });
  expect(result).toMatchObject({ status: 503, body: { error: { code: 'host_error', message: expect.any(String) } } });
  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(saved.revision).toBe(0);
  expect(saved.history).toEqual([]);
});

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
  await fetch(board.url + 'api/commands', { method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'rename-host', commands: [{ type: 'rename', participantId: host, name: 'Planner' }] }) });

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

it('renews the owner-only, git-ignored agent secret and refuses late writes with or without a debate turn ID', async () => {
  const folder = await project('Agent project ');
  folders.push(folder);
  const first = await launch(folder, { noOpen: true });
  hosts.push(first);
  const file = join(folder, '.frames', 'agent-secret');
  const secret = (await readFile(file, 'utf8')).trim();
  const reused = await launch(folder, { noOpen: true });
  expect(reused.reused).toBe(true);
  expect((await readFile(file, 'utf8')).trim()).toBe(secret);
  await first.stop();
  const restarted = await launch(folder, { noOpen: true });
  hosts.push(restarted);
  const current = (await readFile(file, 'utf8')).trim();
  const call = { requestId: 'late', tool: 'add_objects', arguments: { basedOn: 0, objects: [{ type: 'note', text: 'Late', x: 1, y: 1 }] } };
  for (const task of [{}, { taskId: 'ask-t0' }]) {
    expect(await callTool({ url: restarted.url, secret }, 'Planner', { ...call, ...task })).toEqual({ status: 401, body: {
      error: { code: 'unauthorized', message: 'Use the current agent secret in .frames/agent-secret.' },
    } });
  }
  expect((await (await fetch(restarted.url + 'api/board')).json()).objects).toEqual([]);
  expect(current).not.toBe(secret);
  expect((await callTool({ url: restarted.url, secret: current }, 'Planner', call)).status).toBe(200);
  expect((await readFile(join(folder, '.frames', '.gitignore'), 'utf8')).split(/\r?\n/)).toEqual(expect.arrayContaining(['agent-secret', 'server.lock', 'renders/', 'runs/', '*.tmp']));
  if (process.platform === 'win32') {
    const { stdout } = await promisify(execFile)('icacls', [file]);
    const entries = stdout.split(/\r?\n/).map(line => line.replace(file, '').trim()).filter(line => line.includes(':('));
    expect(entries).toEqual([`${process.env['USERDOMAIN']}\\${process.env['USERNAME']}:(F)`]);
  } else {
    expect((await stat(file)).mode & 0o077).toBe(0);
  }
});

it('offers Claude Code and Codex to the host of a launch, enabling only those saved as on', async () => {
  const folder = await project('Agent settings ');
  folders.push(folder);
  await enableAgents(folder, 'codex');
  const first = await launch(folder, { noOpen: true });
  const listed = async ({ url, credential }: { url: string; credential: string }) => (await (await fetch(new URL('api/agent-settings', url), { headers: hostHeaders(credential) })).json()).agents.map((agent: any) => [agent.id, agent.enabled, agent.name]);
  expect(await listed(first)).toEqual([['claude-code', false, 'Claude Code'], ['codex', true, 'Codex']]);
  await first.stop();

  const plain = await launch(folder, { noOpen: true });
  hosts.push(plain);
  expect(await listed(plain)).toEqual([['claude-code', false, 'Claude Code'], ['codex', true, 'Codex']]);
  expect((await readFile(join(folder, '.frames', '.gitignore'), 'utf8')).split(/\r?\n/)).toContain('agents.json');
});

it('lists the tools an agent can call', async () => {
  const board = await openBoard();

  const response = await fetch(board.url + 'api/agent/tools', { headers: { Authorization: `Bearer ${board.secret}` } });

  expect(response.status).toBe(200);
  const { tools } = await response.json();
  expect(tools.map((tool: any) => tool.name)).toEqual(['view_object', 'board_info', 'board_outline', 'read_objects', 'search_board', 'read_document', 'search_document', 'read_guide', 'react', 'create_diagram', 'add_objects', 'update_objects', 'attach_asset', 'edit_document', 'apply_changes', 'suggest_replies', 'start_debate', 'celebrate', 'commiserate']);
  expect(tools.find((tool: any) => tool.name === 'apply_changes').inputSchema).toMatchObject({ type: 'object', required: ['basedOn', 'commands'] });
});

it('ignores a task ID on a browser save, so only agents add changes to a task', async () => {
  const board = await openBoard();

  await fetch(board.url + 'api/commands', { method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'browser-save', taskId: 'task-7', commands: [{ type: 'create', object: object() }] }) });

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
      limits: { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100000, rangeChars: 20000, searchMatches: 100, readPageBytes: 2000000, writeItems: 500 },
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
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'text/markdown', 'X-Frames-Asset-Name': 'release.md' }, body: source,
  });
  expect(upload.status).toBe(201);
  const asset = await upload.json();
  const saved = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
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
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'text/markdown', 'X-Frames-Asset-Name': 'release.md' }, body: 'Checklist',
  });
  expect(upload.status).toBe(201);
  const asset = await upload.json();
  const saved = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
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

it('creates a diagram atomically and returns the original IDs for concurrent retries', async () => {
  const board = await openBoard();
  const call = {
    requestId: 'diagram', tool: 'create_diagram',
    arguments: {
      basedOn: 0, section: 'Release', direction: 'down',
      nodes: [{ ref: 'plan', text: 'Plan' }, { ref: 'ship', text: 'Ship' }],
      edges: [{ from: 'plan', to: 'ship' }],
    },
  };
  const invalid = await callTool(board, 'Planner', { ...call, arguments: { ...call.arguments, edges: [{ from: 'plan', to: 'missing' }] } });
  expect(invalid.body.error.code).toBe('not_found');
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(0);

  const [first, retry] = await Promise.all([callTool(board, 'Planner', call), callTool(board, 'Planner', call)]);
  expect(first.status).toBe(200);
  expect(first.body.next).toBe('Before finishing, call view_object on any created node or the section to see the whole diagram. Fix cramped boxes, crossing connectors, clipped labels and clashing colours with update_objects, then view_object again. '
    + 'Colour nodes by role: start and end mint #d9f8e5, decisions amber #fff0c4, steps lilac #ebe4ff.');
  expect(retry).toEqual(first);
  const changed = await callTool(board, 'Planner', { ...call, arguments: {} });
  expect(changed).toMatchObject({ status: 409, body: { error: { code: 'request_conflict' } } });
  const { created, connectors, section, revision } = first.body;
  const result = await readTool(board, 'read_objects', { ids: [created.plan, created.ship, connectors[0]] });
  expect(result.body.revision).toBe(revision);
  const [plan, ship, edge] = result.body.items;
  expect(plan.parent).toBe(section);
  expect(ship.parent).toBe(section);
  expect(ship.geometry.y).toBeGreaterThan(plan.geometry.y + plan.geometry.height);
  expect(edge.ends).toEqual({ source: { objectId: plan.id, handle: 'bottom' }, target: { objectId: ship.id, handle: 'top' } });
});


const writeTool = (board: Awaited<ReturnType<typeof openBoard>>, tool: string, args: object, id = crypto.randomUUID()) =>
  callTool(board, 'Planner', { requestId: id, tool, arguments: args });

it('adds referenced objects and safely merges updates against browser changes', async () => {
  const board = await openBoard();
  const added = await writeTool(board, 'add_objects', {
    basedOn: 0, objects: [
      { ref: 'note', type: 'note', x: 8, y: 16, parent: 'group' },
      { ref: 'group', type: 'group', x: 40, y: 40 },
    ], connectors: [{ from: 'group', to: 'note' }],
  });
  expect(added.status).toBe(200);
  const { note, group } = added.body.created;

  const seeded = await writeTool(board, 'apply_changes', { basedOn: 1, commands: [{
    type: 'create', object: { ...object('extension'), extra: { retained: true }, style: { ...object().style, extra: 'paint' } },
  }] });
  expect(seeded.status).toBe(200);
  const browser = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'human-edit', commands: [{ type: 'set', objectId: 'extension', field: 'text', expected: 2, incarnation: 2, value: 'Human edit' }] }),
  });
  expect(browser.status).toBe(200);

  const stale = await writeTool(board, 'update_objects', {
    basedOn: 2, objects: [{ id: note, text: 'Independent edit' }, { id: 'extension', text: 'Old draft' }],
  });
  expect(stale.status).toBe(200);
  expect(stale.body).toMatchObject({ outcome: 'partial', conflicts: [
    { id: 'extension', field: 'text', basedOn: 2, changedAt: 3, current: 'Human edit', proposed: 'Old draft' },
  ] });
  const rawArguments = { basedOn: 2, commands: [
    { type: 'set', objectId: 'extension', field: 'text', expected: 3, incarnation: 2, value: 'Still stale' },
  ] };
  const rawId = crypto.randomUUID();
  const raw = await writeTool(board, 'apply_changes', rawArguments, rawId);
  expect(raw.status).toBe(409);
  expect(raw.body.error).toMatchObject({ code: 'stale', details: { outcome: 'conflicted', revision: 5 } });
  expect(await writeTool(board, 'apply_changes', rawArguments, rawId)).toEqual(raw);

  const read = await readTool(board, 'read_objects', { ids: [note] });
  expect(read.body.items[0]).toMatchObject({ content: { text: 'Independent edit' }, parent: group });
  const invalidRemoval = await writeTool(board, 'update_objects', { basedOn: 5, objects: [], remove: [group] });
  expect(invalidRemoval.body.error.code).toBe('invalid_change');
  const accepted = await writeTool(board, 'update_objects', {
    basedOn: 5, objects: [{ id: 'extension', style: { color: '#123456' }, x: 500 }], remove: [group, note],
  });
  expect(accepted).toEqual({ status: 200, body: { revision: 6 } });
  const current = await readTool(board, 'read_objects', { ids: ['extension'] });
  expect(current.body.items[0]).toMatchObject({
    extra: { retained: true }, content: { text: 'Human edit' }, style: { extra: 'paint', color: '#123456' }, geometry: { x: 500 },
  });
  const removed = await readTool(board, 'read_objects', { ids: [group, note, added.body.connectors[0]] });
  expect(removed.body.error.code).toBe('not_found');
});

it('keeps a connector with its object when a delayed removal conflicts', async () => {
  const board = await openBoard();
  const added = await writeTool(board, 'add_objects', { basedOn: 0, objects: [
    { ref: 'a', type: 'note', x: 0, y: 0 }, { ref: 'b', type: 'note', x: 300, y: 0 },
  ], connectors: [{ from: 'a', to: 'b' }] });
  expect(added.status).toBe(200);
  const { a, b } = added.body.created;
  const connector = added.body.connectors[0];
  const human = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'human-edit', commands: [{
      type: 'set', objectId: a, field: 'text', expected: 1, incarnation: 1, value: 'Keep this note',
    }] }),
  });
  expect(human.status).toBe(200);

  const late = await writeTool(board, 'update_objects', {
    basedOn: 1, objects: [{ id: b, text: 'Independent text' }], remove: [a],
  });
  expect(late).toMatchObject({ status: 200, body: { outcome: 'partial', conflicts: [
    { id: a, field: 'object', changedAt: 2, current: { content: { text: 'Keep this note' } }, proposed: null },
  ] } });
  const current = await readTool(board, 'read_objects', { ids: [a, b, connector] });
  expect(current.status).toBe(200);
  expect(current.body.items).toMatchObject([
    { id: a, content: { text: 'Keep this note' } }, { id: b, content: { text: 'Independent text' } }, { id: connector },
  ]);
});

it('refuses paths outside the project and paths into its state, including junctions', async () => {
  const board = await openBoard();
  const outside = await project('Outside agent project ');
  folders.push(outside);
  await writeFile(join(outside, 'private.md'), 'Outside');
  await writeFile(join(board.folder, '.frames', 'private.md'), 'Private state');
  await symlink(outside, join(board.folder, 'outside'), 'junction');
  await symlink(join(board.folder, '.frames'), join(board.folder, 'state'), 'junction');
  for (const path of [join(outside, 'private.md'), 'outside/private.md', '.frames/private.md', 'state/private.md']) {
    const result = await writeTool(board, 'attach_asset', { basedOn: 0, path });
    expect(result).toMatchObject({ status: 403, body: { error: { code: 'path_refused', details: { path } } } });
  }
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(0);
});

it('copies Markdown and its local images, and replaces an attachment without replacing the card', async () => {
  const board = await openBoard();
  const pictures = join(board.folder, 'figures');
  await mkdir(pictures);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>';
  await writeFile(join(pictures, 'chart.svg'), svg);
  await writeFile(join(pictures, 'example.svg'), svg.replace('40', '80'));
  await writeFile(join(board.folder, 'report.md'), [
    '![Chart][chart]', '', '[chart]: figures/chart.svg', '', '~~~md', '![Example](figures/example.svg)', '~~~',
  ].join('\n'));
  const attached = await writeTool(board, 'attach_asset', { basedOn: 0, path: 'report.md' });
  expect(attached.status).toBe(200);
  const { objectId } = attached.body;
  const read = await readTool(board, 'read_objects', { ids: [objectId] });
  const { content } = read.body.items[0];
  expect(Object.keys(content.images)).toEqual(['figures/chart.svg']);
  const image = await fetch(board.url + 'api/assets/' + content.images['figures/chart.svg']);
  expect(await image.text()).toBe(svg);

  const replacement = await writeTool(board, 'attach_asset', { basedOn: 1, objectId, name: 'fresh.html', text: '<h1>Fresh</h1>' });
  expect(replacement).toMatchObject({ status: 200, body: { revision: 2, objectId, mediaType: 'text/html' } });
  const after = await readTool(board, 'read_objects', { ids: [objectId] });
  expect(after.body.items[0]).toMatchObject({ incarnation: 1, source: '<h1>Fresh</h1>', content: { images: {} } });
});

it('replaces the source of an older HTML card whose image map is absent', async () => {
  const board = await openBoard();
  const upload = await fetch(board.url + 'api/assets', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'text/html', 'X-Frames-Asset-Name': 'old.html' }, body: '<h1>Old</h1>',
  });
  const asset = await upload.json();
  const seeded = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'legacy-card', commands: [
      { type: 'asset', asset },
      { type: 'create', object: { ...object('legacy', 'document'), content: { text: '', assetId: asset.id } } },
    ] }),
  });
  expect(seeded.status).toBe(200);
  const result = await writeTool(board, 'attach_asset', { basedOn: 1, objectId: 'legacy', name: 'new.html', text: '<h1>New</h1>' });
  expect(result).toMatchObject({ status: 200, body: { revision: 2, objectId: 'legacy' } });
});

it('keeps a rewired connector when deleting its former endpoint', async () => {
  const board = await openBoard();
  const added = await writeTool(board, 'add_objects', {
    basedOn: 0, objects: ['first', 'second', 'third'].map((ref, i) => ({ ref, type: 'note', x: i * 300, y: 0 })),
    connectors: [{ from: 'first', to: 'second' }],
  });
  const { first, third } = added.body.created;
  const [id] = added.body.connectors;
  const updated = await writeTool(board, 'update_objects', {
    basedOn: 1, objects: [], connectors: [{ id, from: third }], remove: [first],
  });
  expect(updated.status).toBe(200);
  const read = await readTool(board, 'read_objects', { ids: [id] });
  expect(read.body.items[0].ends.source.objectId).toBe(third);
});

it('fits explicit negative and nested positions in a diagram section', async () => {
  const board = await openBoard();
  const diagram = await writeTool(board, 'create_diagram', {
    basedOn: 0, section: 'Nested', at: { x: 100, y: 100 },
    nodes: [
      { ref: 'container', type: 'group', x: -100, y: -40 },
      { ref: 'inside', parent: 'container', x: 750, y: 520 },
    ],
  });
  expect(diagram.status).toBe(200);
  const { created, section } = diagram.body;
  const read = await readTool(board, 'read_objects', { ids: [section, created.container, created.inside] });
  const [frame, group, child] = read.body.items.map((item: { geometry: object }) => item.geometry);
  expect(group.x).toBeGreaterThanOrEqual(0);
  expect(group.y).toBeGreaterThanOrEqual(0);
  expect(frame.x + group.x).toBe(0);
  expect(frame.y + group.y).toBe(60);
  expect(frame.width).toBeGreaterThanOrEqual(group.x + child.x + child.width);
  expect(frame.height).toBeGreaterThanOrEqual(group.y + child.y + child.height);
});

it('answers an unknown agent address or method with the documented error object', async () => {
  const board = await openBoard();
  for (const [path, method] of [['api/agent/call', 'GET'], ['api/agent/nothing', 'POST'], ['api/agent/tasks', 'POST']] satisfies [string, string][]) {
    const response = await fetch(board.url + path, { method, headers: { ...board.headers, Authorization: `Bearer ${board.secret}` }, ...(method === 'POST' ? { body: '{}' } : {}) });
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('unknown_endpoint');
  }
});

it('names the container when removing it would strand its contents', async () => {
  const board = await openBoard();
  const added = await writeTool(board, 'add_objects', { basedOn: 0, objects: [
    { ref: 'group', type: 'group', x: 0, y: 0 }, { ref: 'note', type: 'note', x: 8, y: 8, parent: 'group' },
  ] });
  const { group } = added.body.created;
  const removal = await writeTool(board, 'update_objects', { basedOn: 1, objects: [], remove: [group] });
  expect(removal).toMatchObject({ status: 422, body: { error: { code: 'invalid_change', details: { id: group } } } });
});

it('points invalid_arguments at the failing argument within the call', async () => {
  const board = await openBoard();
  expect((await writeTool(board, 'add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0 }] })).status).toBe(200);
  const cases: [string, object, string][] = [
    ['add_objects', { basedOn: 1, objects: [{ ref: 'a', type: 'note', x: 0, y: 0 }, { ref: 'a', type: 'note', x: 0, y: 0 }] }, 'arguments/objects/1/ref'],
    ['add_objects', { basedOn: 1, objects: [{ type: 'note', x: 'left', y: 0 }] }, 'arguments/objects/0/x'],
    ['apply_changes', { basedOn: 1, commands: [{ type: 'create', object: object('fine') }, { type: 'set', objectId: 'fine', field: 'colour', value: 1, expected: 1, incarnation: 1 }] }, 'arguments/commands/1'],
    ['board_outline', { limit: 0 }, 'arguments/limit'],
    ['board_outline', { colour: 'red' }, 'arguments/colour'],
  ];
  for (const [tool, args, path] of cases) {
    const result = await callTool(board, 'Planner', { requestId: crypto.randomUUID(), tool, arguments: args });
    expect({ tool, result }).toMatchObject({ tool, result: { status: 400, body: { error: { code: 'invalid_arguments', details: { path } } } } });
  }
});

it('reports an unknown tool even when its requestId was used before', async () => {
  const board = await openBoard();
  const used = await callTool(board, 'Planner', { requestId: 'used-once', tool: 'add_objects', arguments: { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0 }] } });
  expect(used.status).toBe(200);
  const unknown = await callTool(board, 'Planner', { requestId: 'used-once', tool: 'paint_board', arguments: {} });
  expect(unknown).toMatchObject({ status: 404, body: { error: { code: 'unknown_tool' } } });
});
it('lets agents rename objects and read their names in the outline', async () => {
 const board = await openBoard();
 await callTool(board, 'Planner', { requestId: 'create-named', tool: 'apply_changes', arguments: { basedOn: 0, commands: [{ type: 'create', object: object('named') }] } });
 const renamed = await callTool(board, 'Planner', { requestId: 'rename-object', tool: 'update_objects', arguments: { basedOn: 1, objects: [{ id: 'named', name: 'Launch plan' }] } });
 expect(renamed.status).toBe(200);
 const saved = await (await fetch(board.url + 'api/board')).json();
 expect(saved.objects[0].name).toBe('Launch plan');
 const outline = await callTool(board, 'Planner', { requestId: 'named-outline', tool: 'board_outline', arguments: {} });
 expect(JSON.stringify(outline.body)).toContain('Launch plan');
});

it('holds a stale attachment replacement without offering to apply its source alone', async () => {
  const board = await openBoard();
  const original = await writeTool(board, 'attach_asset', { basedOn: 0, name: 'original.md', text: 'Original' });
  const { objectId } = original.body;
  const newer = await writeTool(board, 'attach_asset', { basedOn: 1, objectId, name: 'newer.md', text: 'Newer' });
  expect(newer.status).toBe(200);
  const late = await callTool(board, 'Planner', {
    requestId: 'late-attachment', taskId: 'task-attachment', tool: 'attach_asset',
    arguments: { basedOn: 1, objectId, name: 'late.md', text: 'Late' },
  });
  expect(late).toMatchObject({ status: 409, body: { error: { details: {
    outcome: 'conflicted', conflicts: [
      { id: objectId, field: 'assetId', reason: 'changed', requiresBatch: true },
      { id: objectId, field: 'images', reason: 'changed', requiresBatch: true },
    ],
  } } } });
  const saved = await (await fetch(board.url + 'api/board')).json();
  const conflict = must(agentReviews(saved).filter(review => review.sourceTaskId === 'task-attachment')[0], 'agentReviews(saved).filter(review => review.sourceTaskId === \'task-attachment\')[0]');
  expect(conflict.applicable).toBe(false);
  const decision = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'apply-source-alone',
      resolve: { taskId: 'task-attachment', revision: conflict.revision, id: objectId, field: 'assetId', choice: 'apply', against: conflict.against },
      commands: [{ type: 'set', objectId, field: 'assetId', value: conflict.proposed, expected: conflict.against, incarnation: 1 }],
    }),
  });
  expect(decision.status).toBe(409);
  expect((await decision.json()).error).toMatch(/together/);
});

it('records separate decisions for rewires that propose the same removed endpoint', async () => {
  const board = await openBoard();
  const added = await writeTool(board, 'add_objects', {
    basedOn: 0, objects: ['left', 'right', 'shared', 'removed'].map((ref, i) => ({ ref, type: 'note', x: i * 300, y: 0 })),
    connectors: [{ from: 'left', to: 'shared' }, { from: 'right', to: 'shared' }],
  });
  const { removed } = added.body.created;
  const [left, right] = added.body.connectors;
  const deleted = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'remove-endpoint', commands: [{ type: 'delete', objectId: removed, expected: 1, incarnation: 1 }] }),
  });
  expect(deleted.status).toBe(200);
  const result = await callTool(board, 'Planner', {
    requestId: 'rewire', taskId: 'task-rewire', tool: 'update_objects',
    arguments: { basedOn: 1, objects: [], connectors: [{ id: left, to: removed }, { id: right, to: removed }] },
  });
  expect(result.status).toBe(409);
  const saved = await (await fetch(board.url + 'api/board')).json();
  const conflicts = agentReviews(saved).filter(review => review.sourceTaskId === 'task-rewire');
  expect(conflicts.map(conflict => [conflict.id, conflict.field])).toEqual([[left, 'ends'], [right, 'ends']]);
  const decision = await fetch(board.url + 'api/commands', {
    method: 'POST', headers: { ...board.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'keep-left', commands: [],
      resolve: { taskId: 'task-rewire', revision: must(conflicts[0], 'conflicts[0]').revision, id: left, field: 'ends', choice: 'keep', against: must(conflicts[0], 'conflicts[0]').against },
    }),
  });
  expect(decision.status).toBe(200);
  const resolved = agentReviews(await decision.json()).filter(review => review.sourceTaskId === 'task-rewire');
  expect(resolved.map(conflict => conflict.decision?.choice)).toEqual(['keep', undefined]);
});
it('keeps read argument error precedence and exact wire messages', async () => {
  const board = await openBoard();
  const cases: [string, object, string, string][] = [
    ['board_outline', { within: 12, cursor: 'bad', limit: 0 }, 'within', 'Send a section or group ID.'],
    ['board_outline', { cursor: 'bad', limit: 0 }, 'cursor', 'Use the continuation returned by this tool.'],
    ['board_outline', { within: 'missing', limit: 0 }, 'limit', 'Send a limit from 1 to 200.'],
    ['search_board', { query: '', cursor: 'bad', limit: 0 }, 'query', 'Send a query of 1 to 200 characters.'],
    ['search_board', { query: 'hello', limit: 51 }, 'limit', 'Send a limit from 1 to 50.'],
    ['read_objects', { ids: [], cursor: 'bad' }, 'ids', 'Send 1 to 50 object or connector IDs.'],
  ];
  for (const [tool, args, field, message] of cases) {
    expect(await readTool(board, tool, args)).toEqual({ status: 400, body: {
      error: { code: 'invalid_arguments', message: `arguments/${field}: ${message}`, details: { path: `arguments/${field}` } },
    } });
  }
});

/** A large HTML app, one element per line, with a unique marker on line 1,000. */
const bigPage = () => {
  const rows = Array.from({ length: 4000 }, (_, i) => i === 999
    ? '<img class="logo" src="logo.png"> <!-- LOGO -->'
    : `<p class="row-${i}">Row ${i} ${'x'.repeat(50)}</p>`);
  return ['<!doctype html><html><body>', ...rows, '</body></html>'].join('\n');
};
async function boardWithPage(source = bigPage(), name = 'app.html') {
  const board = await openBoard();
  const attached = await writeTool(board, 'attach_asset', { basedOn: 0, name, text: source });
  return { board, id: attached.body.objectId as string, source, revision: attached.body.revision as number };
}

it('reads a document larger than the source limit in parts that add up to the whole', async () => {
  const { board, id, source } = await boardWithPage();
  expect(source.length).toBeGreaterThan(200_000);
  const whole = await readTool(board, 'read_objects', { ids: [id] });
  expect(whole.body.items[0].truncated).toBe(true);

  let text = '';
  let offset: number | undefined = 0;
  let calls = 0;
  while (offset !== undefined) {
    const part: any = await readTool(board, 'read_document', { id, offset, length: 100_000 });
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({ id, totalChars: source.length, totalLines: 4002, mediaType: 'text/html', name: 'app.html' });
    text += part.body.source;
    offset = part.body.nextOffset;
    calls += 1;
  }
  expect(calls).toBeGreaterThanOrEqual(3);
  expect(text).toBe(source);
});

it('reads a range of lines and reports where it ends', async () => {
  const { board, id, source } = await boardWithPage();
  const lines = source.split('\n');
  const part = await readTool(board, 'read_document', { id, startLine: 999, endLine: 1001 });
  expect(part.body).toMatchObject({ startLine: 999, endLine: 1001, totalLines: 4002, source: lines.slice(998, 1001).join('\n') + '\n' });
  expect(part.body.nextOffset).toBeUndefined();
  const open = await readTool(board, 'read_document', { id, startLine: 3990 });
  expect(open.body.source).toBe(lines.slice(3989).join('\n'));
  expect(open.body.endLine).toBe(4002);
  const capped = await readTool(board, 'read_document', { id, startLine: 1 });
  expect(capped.body.source.length).toBeLessThanOrEqual(20_000);
  expect(capped.body.source.endsWith('\n')).toBe(true);
  expect(capped.body.nextOffset).toBe(capped.body.source.length);
  expect(capped.body.endLine).toBe(capped.body.source.split('\n').length - 1);
});

it('refuses source ranges it cannot serve, naming the document size', async () => {
  const { board, id } = await boardWithPage();
  for (const args of [{ id, offset: 1, startLine: 1 }, { id, endLine: 3 }, { id, startLine: 5, endLine: 4 }, { id, length: 0 }, { id, length: 100_001 }, { id, offset: -1 }, { id, extra: 1 }]) {
    expect((await readTool(board, 'read_document', args)).body.error.code, JSON.stringify(args)).toBe('invalid_arguments');
  }
  expect(await readTool(board, 'read_document', { id, startLine: 9000 })).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments', details: { totalLines: 4002 } } } });
  expect(await readTool(board, 'read_document', { id: 'missing' })).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } });
  const note = await writeTool(board, 'add_objects', { basedOn: 1, objects: [{ type: 'note', text: 'hi', x: 0, y: 0 }] });
  const noteId = note.body.created[0];
  expect(await readTool(board, 'read_document', { id: noteId })).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments', details: { path: 'arguments/id' } } } });
});

it('finds text in a document with line numbers and short excerpts', async () => {
  const { board, id } = await boardWithPage();
  const found = await readTool(board, 'search_document', { id, query: 'logo' });
  expect(found.status).toBe(200);
  expect(found.body).toMatchObject({ id, count: 3, totalLines: 4002 });
  expect(found.body.matches[0]).toMatchObject({ line: 1001, column: 13, text: '<img class="logo" src="logo.png"> <!-- LOGO -->' });
  expect(JSON.stringify(found.body).length).toBeLessThan(1000);
  expect((await readTool(board, 'search_document', { id, query: 'LOGO', caseSensitive: true })).body.count).toBe(1);
  const pattern = await readTool(board, 'search_document', { id, query: 'row-39\\d\\b', regex: true, limit: 5 });
  expect(pattern.body.count).toBe(10);
  expect(pattern.body.matches).toHaveLength(5);
  expect(pattern.body.truncated).toBe(true);
  expect(pattern.body.matches[0].line).toBe(392);
  expect((await readTool(board, 'search_document', { id, query: '(', regex: true })).body.error).toMatchObject({ code: 'invalid_arguments', details: { path: 'arguments/query' } });
  expect((await readTool(board, 'search_document', { id, query: 'nothing here' })).body).toMatchObject({ count: 0, matches: [] });
});

it('stops a catastrophic regex search with search_timeout while the board keeps answering', async () => {
  const board = await openBoard();
  const attached = await writeTool(board, 'attach_asset', { basedOn: 0, name: 'a.html', text: 'a'.repeat(60) + '!' });
  const id = attached.body.objectId as string;
  const started = Date.now();
  const slow = readTool(board, 'search_document', { id, query: '(a+)+$', regex: true });
  const pings: number[] = [];
  for (let at = Date.now(); Date.now() - at < 1000; ) {
    const ping = Date.now();
    expect((await fetch(board.url + 'api/board')).status).toBe(200);
    pings.push(Date.now() - ping);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  expect(Math.max(...pings)).toBeLessThan(500);
  const result = await slow;
  expect(result.status).toBe(422);
  expect(result.body.error).toMatchObject({ code: 'search_timeout', details: { id, timeoutMs: 2000 } });
  expect(result.body.error.message).toMatch(/simpl|plain/i);
  expect(Date.now() - started).toBeLessThan(6000);
  expect((await readTool(board, 'search_document', { id, query: 'a{3}!', regex: true })).body).toMatchObject({ count: 1 });
}, 15_000);

it('changes one line of a large document and chains the next edit from the returned revision', async () => {
  const { board, id, source, revision } = await boardWithPage();
  const first = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: '<img class="logo" src="logo.png">', new: '<img class="logo" src="logo.png" style="margin-bottom:24px">' }] });
  expect(first).toMatchObject({ status: 200, body: { objectId: id, mediaType: 'text/html', revision: revision + 1, edits: 1 } });
  expect(first.body.totalChars).toBe(source.length + ' style="margin-bottom:24px"'.length);
  const second = await writeTool(board, 'edit_document', { basedOn: first.body.revision, id, edits: [{ old: 'Row 5 ', new: 'Line 5 ' }] });
  expect(second.status).toBe(200);
  const saved = await (await fetch(board.url + 'api/board')).json();
  const card = saved.objects.find((item: any) => item.id === id);
  expect(card.incarnation).toBe(1);
  const html = await (await fetch(board.url + 'api/assets/' + card.content.assetId)).text();
  expect(html).toBe(source.replace('<img class="logo" src="logo.png">', '<img class="logo" src="logo.png" style="margin-bottom:24px">').replace('Row 5 ', 'Line 5 '));
});

it('rejects an edit whose old text is missing or ambiguous and changes nothing, naming the pair', async () => {
  const { board, id, revision } = await boardWithPage();
  const before = await (await fetch(board.url + 'api/board')).json();
  const missing = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: 'Row 7 ', new: 'A ' }, { old: 'not in the page', new: 'B' }] });
  expect(missing).toMatchObject({ status: 422, body: { error: { code: 'edit_failed', details: { edit: 1, found: 0 } } } });
  const twice = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: 'Row 7 ', new: 'A ' }, { old: 'class="row-1', new: 'class="r1' }] });
  expect(twice).toMatchObject({ status: 422, body: { error: { code: 'edit_failed', details: { edit: 1, found: 1111, lines: [3, 12, 13, 14, 15] } } } });
  const empty = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: '', new: 'A' }] });
  expect(empty.body.error.code).toBe('invalid_arguments');
  const same = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: 'Row 7 ', new: 'Row 7 ' }] });
  expect(same.body.error.code).toBe('invalid_arguments');
  expect(await (await fetch(board.url + 'api/board')).json()).toEqual(before);
});

it('applies pairs in order, so a later pair can match text an earlier one wrote', async () => {
  const { board, id, revision } = await boardWithPage('<p>a</p>\n<p>b</p>');
  const edited = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: '<p>a</p>', new: '<h1>Title</h1>' }, { old: '<h1>Title</h1>', new: '<h1>Final</h1>' }] });
  expect(edited.status).toBe(200);
  expect((await readTool(board, 'read_document', { id })).body.source).toBe('<h1>Final</h1>\n<p>b</p>');
});

it('holds an edit based on an older revision as a conflict and leaves the document alone', async () => {
  const { board, id, revision } = await boardWithPage('<p>a</p>');
  const newer = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: '<p>a</p>', new: '<p>b</p>' }] });
  expect(newer.status).toBe(200);
  const late = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: '<p>b</p>', new: '<p>c</p>' }] });
  expect(late).toMatchObject({ status: 409, body: { error: { code: 'stale', details: { outcome: 'conflicted', conflicts: [{ id, field: 'assetId', reason: 'changed' }, { id, field: 'images', reason: 'changed' }] } } } });
  expect((await readTool(board, 'read_document', { id })).body.source).toBe('<p>b</p>');
});

const bigApp = () => {
  const style = ['<style>', ...Array.from({ length: 800 }, (_, i) => `.c${i} { margin: ${i}px; padding: 4px; color: #333333; }`), '</style>'];
  const sections = Array.from({ length: 40 }, (_, s) => [
    `<section id="panel-${s}" class="panel">`, `<h2>Panel ${s}</h2>`,
    ...Array.from({ length: 100 }, (_, r) => `<p class="cell">${s === 31 && r === 50 ? 'CHECKOUT-BUTTON-TARGET' : `Cell ${s}-${r}`} ${'y'.repeat(30)}</p>`),
    '</section>']).flat();
  const script = ['<script>', ...Array.from({ length: 700 }, (_, i) => `function handler${i}(event) { return event.target.dataset.value + ${i}; }`), '</script>'];
  return ['<!doctype html>', '<html><head><title>Big app</title>', ...style, '</head><body>', '<header id="top"><h1>Big app</h1></header>', '<main>', ...sections, '</main>', ...script, '</body></html>'].join('\n');
};

it('gives an outline of a large HTML document that leads to the part to change', async () => {
  const source = bigApp();
  expect(source.length).toBeGreaterThan(280_000);
  const { board, id, revision } = await boardWithPage(source);
  const result = await readTool(board, 'read_document', { id, outline: true });
  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({ id, name: 'app.html', mediaType: 'text/html', totalChars: source.length });
  const size = JSON.stringify(result.body).length;
  console.log(`outline of ${source.length} chars of HTML: ${size} chars of JSON`);
  expect(size).toBeLessThan(8000);
  expect(result.body.source).toBeUndefined();
  const entries = result.body.outline as { tag: string; id?: string; text?: string; line: number; endLine: number }[];
  expect(entries.find(entry => entry.tag === 'style')).toBeDefined();
  expect(entries.find(entry => entry.tag === 'script')).toBeDefined();
  const panel = entries.find(entry => entry.tag === 'h2' && entry.text === 'Panel 31')!;
  const container = entries.find(entry => entry.id === 'panel-31')!;
  expect(container.line).toBeLessThanOrEqual(panel.line);
  const part = await readTool(board, 'read_document', { id, startLine: container.line, endLine: container.endLine });
  expect(part.body.source).toContain('CHECKOUT-BUTTON-TARGET');
  expect(part.body.source.length).toBeLessThan(10_000);
  const edit = await writeTool(board, 'edit_document', { basedOn: revision, id, edits: [{ old: 'CHECKOUT-BUTTON-TARGET', new: 'PAY-NOW' }] });
  expect(edit.status).toBe(200);
});

it('outlines Markdown and refuses to combine an outline with a range', async () => {
  const { board, id } = await boardWithPage('# Plan\nintro\n## Steps\n1. a\n', 'plan.md');
  expect((await readTool(board, 'read_document', { id, outline: true })).body.outline).toEqual([
    { tag: 'h1', line: 1, endLine: 4, text: 'Plan' }, { tag: 'h2', line: 3, endLine: 4, text: 'Steps' }]);
  for (const extra of [{ startLine: 1 }, { offset: 0 }, { length: 10 }, { endLine: 2 }]) {
    expect((await readTool(board, 'read_document', { id, outline: true, ...extra })).body.error).toMatchObject({ code: 'invalid_arguments', details: { path: 'arguments/outline' } });
  }
  expect((await readTool(board, 'read_document', { id, outline: 'yes' })).body.error.code).toBe('invalid_arguments');
});

it.each(['right', 'down'] as const)('keeps deterministic %s diagram layers across cycles and disconnected nodes', async direction => {
  const board = await openBoard();
  const created = await writeTool(board, 'create_diagram', {
    basedOn: 0, at: { x: 100, y: 200 }, direction,
    nodes: [{ ref: 'a', text: 'A' }, { ref: 'b', text: 'B' }, { ref: 'c', text: 'C' }, { ref: 'd', text: 'D' }],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'c', to: 'd' }],
  });
  expect(created.status).toBe(200);
  const saved = await (await fetch(board.url + 'api/board')).json();
  expect(saved.objects.map((item: { content: { text: string }; geometry: { x: number; y: number } }) =>
    [item.content.text, item.geometry.x, item.geometry.y])).toEqual(direction === 'right'
    ? [['A', 100, 200], ['B', 412, 200], ['C', 100, 428], ['D', 412, 428]]
    : [['A', 100, 200], ['B', 100, 452], ['C', 388, 200], ['D', 388, 452]]);
});
