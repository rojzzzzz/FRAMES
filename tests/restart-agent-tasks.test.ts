import { afterEach, expect, test } from 'vitest';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { agentSecret } from '../src/server/agent-secret';
import { createBoardServer } from '../src/server/http';
import { connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

const stops: (() => Promise<void>)[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  for (const folder of folders.splice(0)) await cleanup(folder);
});

/** A host like the one `frames` starts, answering over HTTP. Stopping it closes its connections and nothing else: its agents are left as they were. */
async function host(folder: string, adapter: AgentAdapter) {
  const secret = await agentSecret(folder);
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'restart-host', join(folder, 'client'), secret, connectAgents({ Planner: adapter }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const stop = async () => { if (!server.listening) return; const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; };
  stops.push(stop);
  const progress = async () => (await fetch(`${url}api/agent-task-progress?board=${store.boardId}&object=plan`)).json() as Promise<{ status: string; error?: { code: string; message: string } }[]>;
  return { url, store, secret, stop, progress };
}
const mention = (agentId: string) => ({ id: 'ask-save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'plan', message: { id: 'ask', text: '@Planner shorten this', mentions: [agentId], selection: [] } } }] });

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
  expect((await fetch(working.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) })).status).toBe(200);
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
  const replay = await fetch(restarted.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mention(agent.id)) });
  expect(replay.status).toBe(200);
  const again = await fetch(restarted.url + 'api/agent/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${restarted.secret}`, 'X-Frames-Agent': 'Planner' },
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
