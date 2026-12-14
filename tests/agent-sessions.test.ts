import { expect, test } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentSessions, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { deterministicAgent } from './deterministic-agent';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { must, cleanup, object, project  } from './helpers';
import type { RunLog } from '../src/server/run-records';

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

test('a running request says which board object the agent is reading', async () => {
  const folder = await project();
  const store = await board(folder);
  await store.change({ id: 'name-card', commands: [{ type: 'set', objectId: 'origin', field: 'name', value: 'Pricing', expected: 1, incarnation: 1 }] });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const sessions = new AgentSessions(store, { async open() { return { async run() {
    await gate;
    return { status: 'completed', explanation: 'Done.' };
  } }; } });
  try {
    sessions.dispatch('Planner', request('one', null));
    await expect.poll(() => sessions.progress('origin')[0]?.status).toBe('active');
    await sessions.call('Planner', { requestId: 'read-pricing', tool: 'read_objects', arguments: { ids: ['origin'] } });
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Reading Pricing…' });
    await sessions.call('Planner', { requestId: 'draw', taskId: 'one', tool: 'create_diagram', arguments: {
      basedOn: store.revision, nodes: [{ ref: 'step', text: 'Choose a plan' }],
    } });
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Drawing a diagram…' });
    await sessions.call('Planner', { requestId: 'late-read', taskId: 'other-task', tool: 'read_objects', arguments: { ids: ['origin'] } });
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Drawing a diagram…' });
    await sessions.call('Planner', { requestId: 'late-mcp-write', tool: 'update_objects', arguments: {
      taskId: 'other-task', basedOn: store.revision, objects: [],
    } });
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Drawing a diagram…' });
    release();
    await sessions.idle();
    expect(sessions.progress('origin')[0]).not.toHaveProperty('activity');
  } finally { release(); await sessions.idle(); await cleanup(folder); }
});

test('native activity follows a request from project work to image generation without exposing tool input', async () => {
  const folder = await project();
  const store = await board(folder);
  let events: RunLog | undefined;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const sessions = new AgentSessions(store, { async open() { return { async run(_payload, { run }) {
    events = run;
    await gate;
    return { status: 'completed', explanation: 'Done.' };
  } }; } });
  try {
    sessions.dispatch('Planner', request('one', null));
    await expect.poll(() => events !== undefined).toBe(true);
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Working…' });
    events?.activity?.('project');
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Working in the project…' });
    events?.activity?.('image');
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Generating an image…' });
    await sessions.call('Planner', { requestId: 'read-again', tool: 'board_outline', arguments: {} });
    expect(sessions.progress('origin')[0]).toMatchObject({ activity: 'Reading the board…' });
    release();
    await sessions.idle();
    events?.activity?.('image');
    expect(sessions.progress('origin')[0]).not.toHaveProperty('activity');
  } finally { release(); await sessions.idle(); await cleanup(folder); }
});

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
    const host = must(store.read().participants[store.ownerId], 'store.read().participants[store.ownerId]').name;
    expect(sessions.dispatch('bad@name', request('one', null))).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments' } } });
    expect(await callAgentTool(store, 'bad@name', { requestId: 'info', tool: 'board_info', arguments: {} })).toMatchObject({ status: 400 });
    expect(sessions.dispatch(host, request('one', null))).toMatchObject({ status: 202, body: { agentName: `${host} (agent)` } });
    await sessions.idle();
  } finally { await store.idle(); await cleanup(folder); }
});

test('board calls from two agents running at once go to each agent\'s own record', async () => {
  const folder = await project('Two agent records ');
  try {
    const store = await board(folder);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const adapter: AgentAdapter = { async open() { return { async run() { await gate; return { status: 'completed', explanation: 'Done.' } as AgentOutcome; } }; } };
    const sessions = new AgentSessions(store, adapter);
    expect(sessions.dispatch('Planner', request('one', null)).status).toBe(202);
    expect(sessions.dispatch('Reviewer', request('two', null)).status).toBe(202);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['active', 'active']);
    await sessions.call('Planner', { requestId: 'p1', tool: 'board_outline', arguments: {} });
    await sessions.call('Reviewer', { requestId: 'r1', tool: 'read_guide', arguments: { name: 'images' } });
    // A write names its task: one for another task is not recorded on this agent's run.
    await sessions.call('Planner', { requestId: 'p2', taskId: 'two', tool: 'read_objects', arguments: { ids: [] } });
    release();
    await sessions.idle();
    const runs = join(folder, '.frames', 'runs');
    const records = await Promise.all((await readdir(runs)).map(async name => JSON.parse(await readFile(join(runs, name), 'utf8')) as { agent: string; guides: string[]; boardCalls: { tool: string }[] }));
    const byAgent = Object.fromEntries(records.map(record => [record.agent, [record.boardCalls.map(call => call.tool), record.guides]]));
    expect(byAgent).toEqual({ Planner: [['board_outline'], []], Reviewer: [['read_guide'], ['images']] });
  } finally { await cleanup(folder); }
});

async function running(folder: string, outcome: AgentOutcome = { status: 'completed', explanation: 'Which direction?' }) {
  const store = await board(folder);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const sessions = new AgentSessions(store, { async open() { return { async run() { await gate; return outcome; } }; } });
  expect(sessions.dispatch('Planner', request('one', null)).status).toBe(202);
  await expect.poll(() => sessions.progress('origin')[0]?.status).toBe('active');
  const suggest = (options: unknown, taskId: string | null = 'one') =>
    sessions.call('Planner', { requestId: crypto.randomUUID(), ...taskId && { taskId }, tool: 'suggest_replies', arguments: { options } });
  const answer = () => store.read().discussions[0]!.messages.find(message => message.authorId !== 'host' && message.text === outcome.explanation);
  return { sessions, suggest, answer, finish: async () => { release(); await sessions.idle(); } };
}

test('an agent offers quick replies during its task and its saved answer carries them, the last offer winning', async () => {
  const folder = await project();
  const { suggest, answer, finish } = await running(folder);
  try {
    expect(await suggest(['Shorter', 'Punchier'])).toMatchObject({ status: 200, body: { suggestions: ['Shorter', 'Punchier'] } });
    expect(await suggest(['Shorter', 'Punchier', 'More playful'])).toMatchObject({ status: 200 });
    await finish();
    expect(answer()?.suggestions).toEqual(['Shorter', 'Punchier', 'More playful']);
  } finally { await cleanup(folder); }
});

test('a task that offered nothing, or did not complete, saves an answer without quick replies', async () => {
  const folder = await project();
  const { finish, answer } = await running(folder);
  const failed = await project();
  const second = await running(failed, { status: 'failed', code: 'runtime_error', explanation: 'It broke.' });
  try {
    await finish();
    expect(answer()).not.toHaveProperty('suggestions');
    expect(await second.suggest(['Retry'])).toMatchObject({ status: 200 });
    await second.finish();
    expect(second.answer()).not.toHaveProperty('suggestions');
  } finally { await cleanup(folder); await cleanup(failed); }
});

test('quick replies are refused with the usual error shapes when the input or the task is wrong', async () => {
  const folder = await project();
  const { suggest, finish } = await running(folder);
  try {
    const rule = 'arguments/options: Offer one to 3 different quick replies of up to 40 characters, each on one line and without @.';
    const invalid = (path: string, message: string) => ({ status: 400, body: { error: { code: 'invalid_arguments', message, details: { path } } } });
    expect(await suggest([])).toMatchObject(invalid('arguments/options', 'arguments/options: send at least 1 item'));
    expect(await suggest(['a', 'b', 'c', 'd'])).toMatchObject({ status: 413, body: { error: { code: 'too_large', details: { limit: 3 } } } });
    expect(await suggest(['x'.repeat(41)])).toMatchObject({ status: 413, body: { error: { code: 'too_large', details: { limit: 40, path: 'arguments/options/0' } } } });
    expect(await suggest(['Yes', 'yes'])).toMatchObject(invalid('arguments/options', rule));
    expect(await suggest(['Ask @Host'])).toMatchObject(invalid('arguments/options', rule));
    expect(await suggest(['Two\nlines'])).toMatchObject(invalid('arguments/options', rule));
    expect(await suggest(['   '])).toMatchObject(invalid('arguments/options', rule));
    expect(await suggest([4])).toMatchObject(invalid('arguments/options/0', 'arguments/options/0: send a string'));
    const refused = { status: 403, body: { error: { code: 'suggestion_refused' } } };
    expect(await suggest(['Shorter'], null)).toMatchObject(refused);
    expect(await suggest(['Shorter'], 'other-task')).toMatchObject(refused);
  } finally { await finish(); await cleanup(folder); }
});

test('quick replies are refused when no task of that agent is running', async () => {
  const folder = await project();
  const store = await board(folder);
  try {
    const call = { requestId: 'idle', taskId: 'one', tool: 'suggest_replies', arguments: { options: ['Shorter'] } };
    expect(await callAgentTool(store, 'Planner', call)).toMatchObject({ status: 403, body: { error: { code: 'suggestion_refused' } } });
    expect(await new AgentSessions(store, deterministicAgent).call('Planner', call)).toMatchObject({ status: 403, body: { error: { code: 'suggestion_refused' } } });
  } finally { await cleanup(folder); }
});
