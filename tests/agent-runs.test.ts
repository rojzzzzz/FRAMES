import { afterEach, expect, test } from 'vitest';
import { once } from 'node:events';
import { connectAgents, AgentSessions, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, cleanup, object, project } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const run of cleanups.splice(0)) await run(); });

/** A fake agent that holds each task until the test releases it, so the board can be read while it works. */
function gated(started: string[] = []) {
  const gates = new Map<string, (outcome: AgentOutcome) => void>();
  const adapter: AgentAdapter = { async open() { return { async run(_payload, { requestId }) {
    started.push(requestId);
    return new Promise<AgentOutcome>(resolve => gates.set(requestId, resolve));
  } }; } };
  const release = async (id: string, outcome: AgentOutcome = { status: 'completed', explanation: 'Done.' }) => {
    await expect.poll(() => gates.has(id)).toBe(true);
    gates.get(id)!(outcome);
  };
  return { adapter, release };
}

async function open(agents: Record<string, AgentAdapter>) {
  const folder = await project('Agent runs ');
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: object('origin') }] });
  const adapter = connectAgents(agents);
  const server = createBoardServer(store, 'runs-host', folder, 'secret', adapter);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  cleanups.push(async () => { server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); });
  return { store, url, headers: hostHeaders(server) };
}
/** What the board poll tells a browser about agents, decoded the way the browser reads it. */
async function agentsHeader(url: string, boardId: string, after: number) {
  const response = await fetch(`${url}api/board?board=${boardId}&after=${after}`);
  const header = response.headers.get('X-Frames-Agents');
  return header === null ? null : JSON.parse(decodeURIComponent(header)) as
    { agents: string[]; runs?: { id: string; agent: string; status: string; activity?: string }[]; badges?: { agent: string; object: string }[] };
}
async function ask({ url, headers }: Awaited<ReturnType<typeof open>>, agent: string, messageId = 'ask-1') {
  const { participants } = await (await fetch(url + 'api/board')).json() as { participants: Record<string, { id: string; name: string }> };
  const mention = Object.values(participants).find(actor => actor.name === agent)!;
  return fetch(url + 'api/commands', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify({ id: 'save-' + messageId, commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: messageId, text: `@${agent} Explain this in plain words, in a short note in free space beside it`, mentions: [mention.id], selection: [] } } }] }) });
}

test('the board poll names the agents people can mention, and nothing about runs while the board is idle', async () => {
  const { adapter } = gated();
  const running = await open({ 'Claude Code': adapter, Codex: adapter });
  const { store, url } = running;
  const header = await agentsHeader(url, store.boardId, -1);
  expect(header).toEqual({ agents: ['Claude Code', 'Codex'] });
  expect(await agentsHeader(url, store.boardId, store.revision)).toEqual({ agents: ['Claude Code', 'Codex'] });
});

test('a board with no agents connected sends no agent header', async () => {
  const folder = await project('No agents ');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'runs-host', folder, 'secret');
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanups.push(async () => { server.close(); server.closeAllConnections(); await cleanup(folder); });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  expect(await agentsHeader(url, store.boardId, -1)).toBeNull();
});

test('a task that is queued or working is listed with what the agent is doing, and leaves the list when it completes', async () => {
  const { adapter, release } = gated();
  const running = await open({ 'Claude Code': adapter });
  const { store, url } = running;
  const saved = await ask(running, 'Claude Code');
  expect(saved.status).toBe(200);
  await expect.poll(async () => (await agentsHeader(url, store.boardId, -1))?.runs).toEqual([{ id: 'ask-1', agent: 'Claude Code', status: 'active', activity: 'Working…' }]);
  await release('ask-1');
  await expect.poll(async () => (await agentsHeader(url, store.boardId, -1))?.runs).toBeUndefined();
});

test('a task that failed stays listed so everyone can see it failed', async () => {
  const { adapter, release } = gated();
  const running = await open({ Codex: adapter });
  const { store, url } = running;
  await ask(running, 'Codex');
  await release('ask-1', { status: 'failed', code: 'runtime_error', explanation: 'Codex could not finish.' });
  await expect.poll(async () => (await agentsHeader(url, store.boardId, -1))?.runs).toEqual([{ id: 'ask-1', agent: 'Codex', status: 'failed' }]);
});

test('sessions list failures only while they are recent', async () => {
  const { adapter, release } = gated();
  const folder = await project('Run ages ');
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: object('origin') }] });
  const sessions = new AgentSessions(store, connectAgents({ Codex: adapter }));
  cleanups.push(async () => { await sessions.idle(); await store.idle(); await cleanup(folder); });
  await sessions.connect();
  const codex = Object.values(store.read().participants).find(actor => actor.name === 'Codex')!;
  const saved = await store.change({ id: 'save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask-1', text: '@Codex Explain this', mentions: [codex.id], selection: [] } } }] }, 'someone');
  await sessions.dispatchMentions(saved.createdMessages);
  await release('ask-1', { status: 'failed', code: 'runtime_error', explanation: 'Nope.' });
  await sessions.idle();
  expect(sessions.visibleRuns(Date.now())).toEqual([{ id: 'ask-1', agent: 'Codex', status: 'failed' }]);
  expect(sessions.visibleRuns(Date.now() + 61 * 60_000)).toEqual([]);
});

test('the board poll tells every browser which object each working agent is on, changed or not', async () => {
  let release!: (outcome: AgentOutcome) => void;
  const reading: AgentAdapter = { async open() { return { async run(_payload, { call }) {
    await call('read_objects', { ids: ['origin'] });
    return new Promise<AgentOutcome>(resolve => { release = resolve; });
  } }; } };
  const running = await open({ 'Claude Code': reading });
  const { store, url } = running;
  await ask(running, 'Claude Code');
  const participants = store.read().participants;
  const claude = Object.values(participants).find(actor => actor.name === 'Claude Code')!.id;
  await expect.poll(async () => (await agentsHeader(url, store.boardId, -1))?.badges).toEqual([{ agent: claude, object: 'origin' }]);
  expect((await agentsHeader(url, store.boardId, store.revision))?.badges).toEqual([{ agent: claude, object: 'origin' }]);
  release({ status: 'completed', explanation: 'Done.' });
  await expect.poll(async () => (await agentsHeader(url, store.boardId, -1))?.badges, { timeout: 5_000 }).toBeUndefined();
});
