import { expect, test } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentSessions, type AgentAdapter } from '../src/server/agent-sessions';
import { agentProfile } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

async function board(folder: string) {
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: object('origin') },
    { type: 'discuss', discussion: { id: 'discussion', objectId: 'origin', message: { id: 'one', text: 'First', mentions: [] } } },
    ...['two', 'three'].map(id => ({ type: 'reply' as const, discussionId: 'discussion', message: { id, text: id, mentions: [] } })),
  ] });
  return store;
}
const request = (requestId: string, payload: unknown = null) => ({ discussionId: 'discussion', requestId, payload });
const journal = (folder: string) => readdir(join(folder, '.frames', 'recovery', 'tasks')).catch(() => [] as string[]);

/** A host that stops while its agent is still working: the agent never answers and the first host is simply abandoned. */
async function stalledHost(folder: string, requests: string[]) {
  const store = await board(folder);
  const started: string[] = [];
  const adapter: AgentAdapter = { async open() { return { run(_payload, { requestId }) {
    started.push(requestId);
    return new Promise(() => { /* never answers: the host stops first */ });
  } }; } };
  const sessions = new AgentSessions(store, adapter);
  for (const id of requests) expect(sessions.dispatch('Planner', request(id)).status).toBe(202);
  await expect.poll(() => started.length).toBeGreaterThan(0);
  await expect.poll(async () => (await journal(folder)).length).toBe(requests.length);
  return { store, sessions };
}
const restart = async (folder: string, adapter: AgentAdapter = { async open() { throw new Error('A restart must not start an agent.'); } }) => {
  const store = await ProjectStore.open(folder);
  return { store, sessions: new AgentSessions(store, adapter) };
};

test('a request that was running when the host stopped comes back as interrupted, and is not run again', async () => {
  const folder = await project();
  try {
    await stalledHost(folder, ['one']);
    const opened: string[] = [];
    const { sessions } = await restart(folder, { async open() { opened.push('opened'); return { async run() { return { status: 'completed', explanation: 'Ran again.' }; } }; } });
    expect(sessions.progress('origin')).toEqual([{
      taskId: 'one', requestId: 'one', agentId: expect.any(String), agentName: 'Planner', status: 'interrupted',
      error: { code: 'restart_interrupted', message: 'FRAMES stopped while Planner was working on this request. No changes were saved for it. Anything it did in the project folder was not tracked, so check the project before you ask again.' },
    }]);
    expect(sessions.dispatch('Planner', request('one'))).toMatchObject({ status: 200, body: { status: 'interrupted' } });
    await sessions.idle();
    expect(opened).toEqual([]);
  } finally { await cleanup(folder); }
});

test('a request still waiting behind another one says nothing ran for it', async () => {
  const folder = await project();
  try {
    await stalledHost(folder, ['one', 'two']);
    const { sessions } = await restart(folder);
    const tasks = new Map(sessions.progress('origin').map(task => [task.requestId, task]));
    expect(tasks.get('one')).toMatchObject({ status: 'interrupted', error: { code: 'restart_interrupted' } });
    expect(tasks.get('two')).toMatchObject({ status: 'interrupted', error: {
      code: 'restart_before_start', message: 'FRAMES stopped before Planner started this request. Nothing ran for it. Mention Planner again to ask.',
    } });
    expect(sessions.queue()).toEqual({ queued: 0, active: 0 });
  } finally { await cleanup(folder); }
});

test('changes an interrupted request already saved stay on the board and are counted', async () => {
  const folder = await project();
  try {
    const { store, sessions } = await stalledHost(folder, ['one']);
    for (const id of ['first', 'second']) {
      const reply = await sessions.call('Planner', { requestId: `write-${id}`, taskId: 'one', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'note', text: id, x: 10, y: 10 }] } });
      expect(reply.status).toBe(200);
    }
    const before = store.read();
    const restarted = await restart(folder);
    expect(restarted.sessions.progress('origin')[0]?.error?.message).toBe('FRAMES stopped while Planner was working on this request. 2 changes it saved stay on the board. Anything else it did in the project folder was not tracked, so check the project before you ask again.');
    expect(restarted.store.read()).toEqual(before);
  } finally { await cleanup(folder); }
});

test('a request whose answer was saved before the host stopped is completed, not interrupted', async () => {
  const folder = await project();
  try {
    const { store, sessions: first } = await stalledHost(folder, ['one']);
    // The answer reached the board and the host stopped before it recorded that.
    const agentId = first.progress('origin')[0]!.agentId;
    await store.changeAgent(agentId, async board => ({ result: undefined, profile: agentProfile(board, agentId, 'Planner'), request: {
      id: 'agent-answer', taskId: 'one', commands: [{ type: 'reply', discussionId: 'discussion', message: { id: 'agent-answer', text: 'Done.', mentions: [] } }],
    } }));
    const { sessions } = await restart(folder);
    expect(sessions.progress('origin')).toEqual([]);
    expect(sessions.dispatch('Planner', request('one'))).toMatchObject({ status: 409, body: { error: { code: 'request_finished' } } });
    await expect.poll(async () => await journal(folder)).toEqual([]);
  } finally { await cleanup(folder); }
});

test('the interrupted state survives later restarts and the old agent process cannot change the board under it', async () => {
  const folder = await project();
  try {
    await stalledHost(folder, ['one']);
    await restart(folder);
    const { store, sessions } = await restart(folder);
    expect(sessions.progress('origin')[0]).toMatchObject({ status: 'interrupted', error: { code: 'restart_interrupted' } });
    const before = store.read();
    const late = await sessions.call('Planner', { requestId: 'late', taskId: 'one', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'note', text: 'late', x: 1, y: 1 }] } });
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'task_finished' } } });
    expect(store.read()).toEqual(before);
  } finally { await cleanup(folder); }
});

test('a finished request leaves nothing to recover, and the recovery record holds no request text', async () => {
  const folder = await project();
  const store = await board(folder);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  const sessions = new AgentSessions(store, { async open() { return { async run() { started = true; await gate; return { status: 'completed', explanation: 'Done.' }; } }; } });
  try {
    sessions.dispatch('Planner', request('one', { text: 'private plans for the merger' }));
    // The record exists as 'queued' first. The host saves it as 'active' before the agent runs, so wait for the agent.
    await expect.poll(() => started).toBe(true);
    const [file] = await journal(folder);
    const text = await readFile(join(folder, '.frames', 'recovery', 'tasks', file!), 'utf8');
    expect(text).not.toContain('private plans');
    expect(JSON.parse(text)).toMatchObject({ requestId: 'one', status: 'active', agentName: 'Planner' });
    release();
    await sessions.idle();
    expect(await journal(folder)).toEqual([]);
  } finally { release(); await sessions.idle(); await cleanup(folder); }
});
