import { afterEach, expect, test } from 'vitest';
import { once } from 'node:events';
import { cp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { agentSecret } from '../src/server/agent-secret';
import { createBoardServer } from '../src/server/http';
import { connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { hostHeaders, cleanup, object, project } from './helpers';

const stops: (() => Promise<void>)[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  for (const folder of folders.splice(0)) await cleanup(folder);
});

/** A host like the one `frames` starts, answering over HTTP. Stopping it closes its connections and nothing else: its agents are left as they were. */
async function host(folder: string, adapter: AgentAdapter, others: Record<string, AgentAdapter> = {}, writer = writeAtomic) {
  const secret = await agentSecret(folder);
  const store = await ProjectStore.open(folder, writer);
  const server = createBoardServer(store, 'restart-host', join(folder, 'client'), secret, connectAgents({ Planner: adapter, ...others }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const stop = async () => { if (!server.listening) return; const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; };
  stops.push(stop);
  const progress = async () => (await fetch(`${url}api/agent-task-progress?board=${store.boardId}&object=plan`)).json() as Promise<{ status: string; error?: { code: string; message: string } }[]>;
  return { url, store, secret, stop, progress, headers: hostHeaders(server) };
}
const mention = (agentId: string) => ({ id: 'ask-save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'plan', message: { id: 'ask', text: '@Planner shorten this', mentions: [agentId], selection: [] } } }] });

test('an agent never starts if FRAMES cannot save that it started', async () => {
  const folder = await project('Cannot record start ');
  folders.push(folder);
  const first = await ProjectStore.open(folder);
  await first.change({ id: 'seed', commands: [{ type: 'create', object: object('plan') }] });
  const tasks = join(folder, '.frames', 'recovery', 'tasks');
  let opened = 0, blocked = false;
  const running = await host(folder, { async open() { opened++; return { async run() { return { status: 'completed', explanation: 'I ran.' }; } }; } }, {}, async (file, board) => {
    if (!blocked && board.discussions.length) {
      await rename(tasks, tasks + '-backup');
      await writeFile(tasks, 'in the way');
      blocked = true;
    }
    await writeAtomic(file, board);
  });
  const agent = Object.values(running.store.read().participants).find(actor => actor.kind === 'agent')!;
  const response = await fetch(running.url + 'api/commands', { method: 'POST', headers: { ...running.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) });
  expect(response.status).toBe(200);
  await expect.poll(() => running.store.read().discussions[0]?.messages[1]?.text).toBe('FRAMES could not record the start. Planner did not run.');
  expect(opened).toBe(0);
  await running.stop();
  await rm(tasks);
  await rename(tasks + '-backup', tasks);
  expect(await (await host(folder, never)).progress()).toEqual([]);
});

test('a host restarted during an agent task reports it interrupted, keeps what it saved, and never asks the agent again', async () => {
  const folder = await project('Restart agent ');
  folders.push(folder);
  const first = await ProjectStore.open(folder);
  await first.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch checklist' } } }] });
  let wrote = false;
  const working = await host(folder, { async open() { return { async run(_payload, { call }) {
    const reply = await call('add_objects', { basedOn: (await (await fetch(working.url + 'api/board')).json()).revision, objects: [{ type: 'note', text: 'Draft', x: 5, y: 5 }] });
    wrote = reply.status === 200;
    return new Promise(() => { /* The host stops before the agent answers. */ });
  } }; } });
  const agent = Object.values(working.store.read().participants).find(actor => actor.kind === 'agent')!;
  expect((await fetch(working.url + 'api/commands', { method: 'POST', headers: { ...working.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) })).status).toBe(200);
  await expect.poll(() => wrote).toBe(true);
  expect((await working.progress())[0]?.status).toBe('active');
  await working.stop();
  const savedBoard = await readFile(join(folder, '.frames', 'board.json'), 'utf8');

  let opened = 0;
  const restarted = await host(folder, { async open() { opened++; return { async run() { return { status: 'completed', explanation: 'Ran again.' }; } }; } });
  expect(await restarted.progress()).toEqual([{
    taskId: 'ask', requestId: 'ask', agentId: agent.id, agentName: 'Planner', status: 'interrupted',
    error: { code: 'restart_interrupted', message: 'FRAMES stopped while Planner was working on this request. 1 change it saved stays on the board. Anything else it did in the project folder was not tracked, so check the project before you ask again.' },
  }]);
  // Saving the same message again, or asking for the same task over HTTP, reports the interruption and runs nothing.
  const replay = await fetch(restarted.url + 'api/commands', { method: 'POST', headers: { ...restarted.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) });
  expect(replay.status).toBe(200);
  const again = await fetch(restarted.url + 'api/agent/tasks', { method: 'POST', headers: { ...restarted.headers, 'Content-Type': 'application/json', Authorization: `Bearer ${restarted.secret}`, 'X-Frames-Agent': 'Planner' },
    body: JSON.stringify({ discussionId: 'thread', requestId: 'ask', payload: { messageId: 'ask' } }) });
  expect(await again.json()).toMatchObject({ status: 'interrupted' });
  expect(opened).toBe(0);
  expect(restarted.store.read().objects.filter(item => item.content['text'] === 'Draft')).toHaveLength(1);
  expect(await readFile(join(folder, '.frames', 'board.json'), 'utf8')).toBe(savedBoard);
  // Recovery records and the agent's own session data stay apart from the board people see, and none holds the host's secret.
  for (const file of ['board.json', ...(await readdir(join(folder, '.frames', 'recovery', 'tasks'))).map(name => join('recovery', 'tasks', name))]) {
    expect(await readFile(join(folder, '.frames', file), 'utf8')).not.toContain(restarted.secret);
  }
});

/** A project with one note, and a host whose files are copied to `crashed` right after the save that holds a message with `text`: what a crash at that instant leaves. */
async function crashingHost(text: string, adapter: AgentAdapter, others: Record<string, AgentAdapter> = {}) {
  const folder = await project('Crash after save '), crashed = await project('Crash after save ');
  folders.push(folder, crashed);
  const first = await ProjectStore.open(folder);
  await first.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch checklist' } } }] });
  let copied = false;
  const running = await host(folder, adapter, others, async (file, board) => {
    await writeAtomic(file, board);
    if (copied || !board.discussions.some(item => item.messages.some(message => message.text === text))) return;
    await cp(join(folder, '.frames'), join(crashed, '.frames'), { recursive: true });
    copied = true;
  });
  const agents = Object.fromEntries(Object.values(running.store.read().participants).map(actor => [actor.name, actor.id]));
  const ask = (mentions: string[] | undefined, text_ = text) => fetch(running.url + 'api/commands', { method: 'POST', headers: { ...running.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'ask-save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'plan', message: { id: 'ask', text: text_, mentions, selection: [] } } }] }) });
  return { crashed, agents, ask, running, copied: () => copied };
}
const answers = (explanation: string): AgentAdapter => ({ async open() { return { async run() { return { status: 'completed', explanation }; } }; } });
const never: AgentAdapter = { async open() { throw new Error('A restart must not start an agent.'); } };
const beforeStart = (agentName: string) => ({ code: 'restart_before_start', message: `FRAMES stopped before ${agentName} started this request. Nothing ran for it. Mention ${agentName} again to ask.` });

test('a mention on the board when the host died before starting its agent says nothing ran for it', async () => {
  const { crashed, agents, ask } = await crashingHost('@Planner shorten this', answers('Done.'));
  expect((await ask([agents['Planner']!])).status).toBe(200);
  const restarted = await host(crashed, never);
  expect(await restarted.progress()).toMatchObject([{ requestId: 'ask', agentName: 'Planner', status: 'interrupted', error: beforeStart('Planner') }]);
});

test('a hand-off on the board when the host died before starting the second agent says nothing ran for it', async () => {
  const { crashed, agents, ask, copied } = await crashingHost('@Reviewer check this', answers('@Reviewer check this'), { Reviewer: answers('Checked.') });
  expect((await ask([agents['Planner']!], '@Planner shorten this')).status).toBe(200);
  await expect.poll(copied).toBe(true);
  const restarted = await host(crashed, never, { Reviewer: never });
  // Planner's own request ended with its answer; only the one it handed on was lost.
  expect(await restarted.progress()).toMatchObject([{ agentName: 'Reviewer', status: 'interrupted', error: beforeStart('Reviewer') }]);
});

test('a debate asked for when the host died before opening it says nothing ran for it, and one that opened is left to resume', async () => {
  const text = '@Planner debate @Reviewer tabs or spaces?';
  const silent: AgentAdapter = { async open() { return { run: () => new Promise(() => { /* The host stops during the first turn. */ }) }; } };
  const { crashed, agents, ask, running } = await crashingHost(text, silent, { Reviewer: never });
  expect((await ask([agents['Planner']!, agents['Reviewer']!])).status).toBe(200);
  const queued = await readFile(join(crashed, '.frames', 'recovery', 'tasks', 'ask.json'));
  expect(await (await host(crashed, never, { Reviewer: never })).progress()).toMatchObject([{ status: 'interrupted', error: beforeStart('Planner') }]);

  const folder = folders.at(-2)!;
  await expect.poll(async () => (await (await fetch(running.url + 'api/debates')).json()).debates.length).toBe(1);
  await expect.poll(() => readdir(join(folder, '.frames', 'recovery', 'tasks'))).toEqual([]);
  await running.stop();
  // A host that died between saving the debate and dropping the request leaves both: the debate says what became of it.
  await writeFile(join(folder, '.frames', 'recovery', 'tasks', 'ask.json'), queued);
  expect(await (await host(folder, never, { Reviewer: never })).progress()).toEqual([]);
});

test.each([{ mentions: [] }, { mentions: undefined }])('a saved HTTP debate with $mentions for mentions is reported after a crash', async ({ mentions }) => {
  const { crashed, ask } = await crashingHost('@Planner debate @Reviewer tabs or spaces?', never, { Reviewer: never });
  expect((await ask(mentions)).status).toBe(200);
  const restarted = await host(crashed, never, { Reviewer: never });
  expect(await restarted.progress()).toMatchObject([{ requestId: 'ask', status: 'interrupted', error: {
    code: 'restart_before_start', message: 'FRAMES stopped before Planner started this request. Nothing ran for it. Mention Planner again to ask.',
  } }]);
});

test('a debate whose own record cannot be saved is still a request the restart reports', async () => {
  const { agents, ask, running } = await crashingHost('never said', never, { Reviewer: never });
  const folder = folders.at(-2)!, debates = join(folder, '.frames', 'debates');
  // A file where the folder belongs: no debate can be saved.
  await rm(debates, { recursive: true });
  await writeFile(debates, 'in the way');
  expect((await ask([agents['Planner']!, agents['Reviewer']!], '@Planner debate @Reviewer tabs or spaces?')).status).toBe(200);
  await running.stop();
  await running.store.idle();
  await rm(debates);
  expect(await (await host(folder, never, { Reviewer: never })).progress()).toMatchObject([{ status: 'interrupted', error: beforeStart('Planner') }]);
});

test('a debate requested through an agent is refused when it cannot be saved, and the discussion keeps the reason', async () => {
  const { agents, ask, running } = await crashingHost('never said', { async open() { return { async run(_payload, { call }) {
    const reply = await call('start_debate', { question: 'Tabs or spaces?' });
    toolReply = reply;
    return { status: 'completed', explanation: 'Started the debate.' };
  } }; } });
  let toolReply: unknown;
  const folder = folders.at(-2)!, records = join(folder, '.frames', 'debates');
  await rm(records, { recursive: true });
  await writeFile(records, 'in the way');
  expect((await ask([agents['Planner']!], '@Planner argue both sides of this')).status).toBe(200);
  await expect.poll(() => toolReply).toMatchObject({ status: 503, body: { error: { code: 'debate_save_failed', message: 'FRAMES could not save the debate. It did not start.' } } });
  await expect.poll(() => running.store.read().discussions[0]?.messages[1]?.text).toBe('FRAMES could not save the debate. It did not start.');
  expect((await (await fetch(running.url + 'api/debates')).json()).debates).toEqual([]);
  await running.stop();
  const restarted = await host(folder, never);
  expect(restarted.store.read().discussions[0]?.messages[1]?.text).toBe('FRAMES could not save the debate. It did not start.');
  expect((await (await fetch(restarted.url + 'api/debates')).json()).debates).toEqual([]);
});

test('a restart keeps the failed debate reason even if the agent never answered', async () => {
  let toolReply: unknown;
  const { agents, ask, running } = await crashingHost('never said', { async open() { return { async run(_payload, { call }) {
    toolReply = await call('start_debate', { question: 'Tabs or spaces?' });
    return new Promise(() => { /* FRAMES stops before the agent finishes answering. */ });
  } }; } });
  const folder = folders.at(-2)!, records = join(folder, '.frames', 'debates');
  await rm(records, { recursive: true });
  await writeFile(records, 'in the way');
  expect((await ask([agents['Planner']!], '@Planner argue both sides of this')).status).toBe(200);
  await expect.poll(() => toolReply).toMatchObject({ status: 503 });
  await running.stop();
  const restarted = await host(folder, never);
  expect(await restarted.progress()).toMatchObject([{ requestId: 'ask', status: 'interrupted', error: {
    code: 'debate_save_failed', message: 'FRAMES could not save the debate. It did not start.',
  } }]);
});

test('an agent left over from before the restart cannot write for a request whose discussion was deleted meanwhile', async () => {
  let started = false;
  const { agents, ask, running } = await crashingHost('never said', { async open() { return { run() { started = true; return new Promise(() => { /* The host stops first. */ }); } }; } });
  const folder = folders.at(-2)!;
  await ask([agents['Planner']!], '@Planner shorten this');
  await expect.poll(() => started).toBe(true);
  await running.store.change({ id: 'tidy', commands: [{ type: 'delete-discussion', discussionId: 'thread' }] });
  await running.stop();
  const restarted = await host(folder, never);
  const late = await fetch(restarted.url + 'api/agent/call', { method: 'POST', headers: { ...restarted.headers, 'Content-Type': 'application/json', Authorization: `Bearer ${restarted.secret}`, 'X-Frames-Agent': 'Planner' },
    body: JSON.stringify({ requestId: 'late', taskId: 'ask', tool: 'add_objects', arguments: { basedOn: restarted.store.revision, objects: [{ type: 'note', text: 'late', x: 1, y: 1 }] } }) });
  expect([late.status, await late.json()]).toMatchObject([409, { error: { code: 'task_finished' } }]);
  expect(restarted.store.read().objects.map(item => item.id)).toEqual(['plan']);
});

test('a hand-off past the limit of agent hops starts nothing, so a restart does not call it interrupted', async () => {
  const { agents, ask, running } = await crashingHost('never said', answers('@Reviewer over to you'), { Reviewer: answers('@Planner back to you') });
  const folder = folders.at(-2)!;
  expect((await ask([agents['Planner']!], '@Planner shorten this')).status).toBe(200);
  await expect.poll(() => running.store.read().discussions.flatMap(item => item.messages).length).toBe(4);
  await expect.poll(() => readdir(join(folder, '.frames', 'recovery', 'tasks'))).toEqual([]);
  await running.stop();
  expect(await (await host(folder, never, { Reviewer: never })).progress()).toEqual([]);
});

test('a mention whose save failed is no request, before or after a restart', async () => {
  const folder = await project('Failed save ');
  folders.push(folder);
  const first = await ProjectStore.open(folder);
  await first.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch checklist' } } }] });
  const working = await host(folder, never, {}, async (file, board) => {
    if (board.discussions.length) throw new Error('The disk is full.');
    await writeAtomic(file, board);
  });
  const agent = Object.values(working.store.read().participants).find(actor => actor.kind === 'agent')!;
  expect((await fetch(working.url + 'api/commands', { method: 'POST', headers: { ...working.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) })).status).toBe(503);
  expect(await working.progress()).toEqual([]);
  await working.stop();
  expect(await (await host(folder, never)).progress()).toEqual([]);
});
