import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { AgentSessions, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { deterministicAgent } from '../src/server/deterministic-agent';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

async function board(folder: string) {
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: object('origin') },
    { type: 'discuss', discussion: { id: 'discussion', objectId: 'origin', message: { id: 'one', text: 'First', mentions: [] } } },
    ...['two', 'three', 'four'].map(id => ({
      type: 'reply' as const, discussionId: 'discussion', message: { id, text: id, mentions: [] },
    })),
  ] });
  return store;
}

const request = (requestId: string, payload: unknown) => ({ discussionId: 'discussion', requestId, payload });

test('each board and agent binding opens once and runs one task at a time', async () => {
  const firstFolder = await project(), secondFolder = await project();
  const firstBoard = await board(firstFolder), secondBoard = await board(secondFolder);
  const opened: string[] = [];
  const runs: Array<{ boardId: string; requestId: string; turn: number; nativeSessionId: string }> = [];
  let finishFirst!: (outcome: AgentOutcome) => void;
  const firstRun = new Promise<AgentOutcome>(resolve => { finishFirst = resolve; });
  const adapter: AgentAdapter = {
    async open({ boardId, agentId }) {
      opened.push(`${boardId}/${agentId}`);
      let turn = 0;
      const nativeSessionId = `native-session-id-fixture-${opened.length}`;
      return {
        async run(_payload, { requestId }) {
          runs.push({ boardId, requestId, turn: ++turn, nativeSessionId });
          if (boardId === firstBoard.boardId && requestId === 'one') return firstRun;
          return { status: 'completed', explanation: 'Finished.' };
        },
      };
    },
  };
  const first = new AgentSessions(firstBoard, adapter), second = new AgentSessions(secondBoard, adapter);
  try {
    expect(first.dispatch('Planner', request('one', { b: 2, a: 1 })).status).toBe(202);
    expect(first.dispatch('planner', request('one', { a: 1, b: 2 })).status).toBe(200);
    expect(first.dispatch('Planner', request('one', 'changed')).status).toBe(409);
    expect(first.dispatch('Planner', request('two', null)).status).toBe(202);
    expect(first.dispatch('Reviewer', request('three', null)).status).toBe(202);
    expect(second.dispatch('Planner', request('one', null)).status).toBe(202);
    await expect.poll(() => first.progress('origin').map(task => task.status)).toEqual(['active', 'queued', 'completed']);
    await expect.poll(() => second.progress('origin').map(task => task.status)).toEqual(['completed']);
    expect(new Set(opened).size).toBe(3);
    expect(opened).toHaveLength(3);
    finishFirst({ status: 'completed', explanation: 'Finished first.' });
    await expect.poll(() => first.progress('origin').map(task => task.status)).toEqual(['completed', 'completed', 'completed']);
    const original = runs.find(run => run.boardId === firstBoard.boardId && run.requestId === 'one')!;
    expect(runs.find(run => run.requestId === 'two')).toEqual({ ...original, requestId: 'two', turn: 2 });
    const otherBoard = runs.find(run => run.boardId === secondBoard.boardId)!;
    expect(otherBoard).toMatchObject({ requestId: 'one', turn: 1 });
    expect(otherBoard.nativeSessionId).not.toBe(original.nativeSessionId);
    expect(JSON.stringify(first.progress('origin'))).not.toContain('native-session-id-fixture');
    expect(await readFile(firstBoard.file, 'utf8')).not.toContain('native-session-id-fixture');
    expect(new AgentSessions(firstBoard, adapter).dispatch('Planner', request('one', null))).toMatchObject({
      status: 409, body: { error: { code: 'request_finished' } },
    });
  } finally {
    finishFirst({ status: 'interrupted', explanation: 'Interrupted.' });
    await Promise.all([firstBoard.idle(), secondBoard.idle()]);
    await Promise.all([cleanup(firstFolder), cleanup(secondFolder)]);
  }
});

test('the deterministic adapter reports failures and advances its queue', async () => {
  const folder = await project();
  const store = await board(folder);
  try {
    const sessions = new AgentSessions(store, deterministicAgent);
    sessions.dispatch('Planner', request('one', { outcome: 'unknown' }));
    sessions.dispatch('Planner', request('two', { outcome: 'permission_denied' }));
    sessions.dispatch('Planner', request('three', { outcome: 'runtime_error' }));
    sessions.dispatch('Planner', request('four', { outcome: 'completed' }));
    await expect.poll(() => sessions.progress('origin').map(task => [task.status, task.error?.code])).toEqual([
      ['failed', 'capability_unavailable'], ['failed', 'permission_denied'], ['failed', 'runtime_error'], ['completed', undefined],
    ]);
    expect(store.revision).toBe(5);
  } finally {
    await store.idle();
    await cleanup(folder);
  }
});

test('opens the agent again for the next task after a failed open', async () => {
  const folder = await project();
  const store = await board(folder);
  let attempts = 0;
  const adapter: AgentAdapter = {
    async open() {
      if (++attempts === 1) throw new Error('runtime not ready');
      return { async run() { return { status: 'completed', explanation: 'Finished.' }; } };
    },
  };
  const sessions = new AgentSessions(store, adapter);
  try {
    expect(sessions.dispatch('Planner', request('one', null)).status).toBe(202);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['failed']);
    expect(sessions.dispatch('Planner', request('two', null)).status).toBe(202);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['failed', 'completed']);
    expect(attempts).toBe(2);
  } finally {
    await cleanup(folder);
  }
});

test('an agent may share a person’s name but not use a malformed one', async () => {
  const folder = await project();
  const store = await board(folder);
  const adapter: AgentAdapter = { async open() { return { async run() { return { status: 'completed', explanation: 'Done.' }; } }; } };
  const sessions = new AgentSessions(store, adapter);
  try {
    const host = store.read().participants[store.ownerId].name;
    expect(sessions.dispatch('bad@name', request('one', null))).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments' } } });
    expect(await callAgentTool(store, 'bad@name', { requestId: 'info', tool: 'board_info', arguments: {} })).toMatchObject({ status: 400 });
    expect(sessions.dispatch(host, request('one', null))).toMatchObject({ status: 202, body: { agentName: `${host} (agent)` } });
    await sessions.idle();
  } finally { await store.idle(); await cleanup(folder); }
});
