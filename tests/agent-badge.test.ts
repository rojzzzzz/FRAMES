import { expect, test } from 'vitest';
import { AgentSessions, type AgentOutcome } from '../src/server/agent-sessions';
import { agentId } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import type { RunLog } from '../src/server/run-records';
import { cleanup, object, project } from './helpers';

const SECOND = 1000;

/** A board with three notes, and an agent whose run stays open until it is told how it ended. */
async function working() {
  const folder = await project();
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: object('origin') }, { type: 'create', object: object('plan') }, { type: 'create', object: object('budget') },
    { type: 'discuss', discussion: { id: 'discussion', objectId: 'origin', message: { id: 'one', text: 'First', mentions: [] } } },
  ] });
  let events: RunLog | undefined;
  let end!: (outcome: AgentOutcome) => void;
  const ended = new Promise<AgentOutcome>(resolve => { end = resolve; });
  const sessions = new AgentSessions(store, { async open() { return { async run(_payload, { run }) { events = run; return ended; } }; } });
  sessions.dispatch('Planner', { discussionId: 'discussion', requestId: 'one', payload: null });
  await expect.poll(() => events !== undefined).toBe(true);
  let calls = 0;
  const call = (tool: string, args: Record<string, unknown>) => sessions.call('Planner', { requestId: `call-${++calls}`, taskId: 'one', tool, arguments: args });
  const planner = agentId(store.boardId, 'Planner');
  /** Where the badge is `later` milliseconds from now. */
  const badge = (later = 0) => sessions.visibleBadges(Date.now() + later);
  const on = (objectId: string) => [{ agent: planner, object: objectId }];
  return {
    store, sessions, call, badge, on, native: () => events?.activity?.('project'), end,
    async close() { end({ status: 'completed', explanation: 'Done.' }); await sessions.idle(); await cleanup(folder); },
  };
}

test('the badge sits on the object the agent reads and moves to the next one it edits', async () => {
  const run = await working();
  try {
    expect(run.badge()).toEqual([]);
    await run.call('read_objects', { ids: ['plan'] });
    expect(run.badge()).toEqual(run.on('plan'));
    await run.call('update_objects', { basedOn: run.store.revision, objects: [{ id: 'budget', text: 'Ten' }] });
    expect(run.badge(1.5 * SECOND)).toEqual(run.on('budget'));
  } finally { await run.close(); }
});

test('a short step stays for a second before the badge moves on', async () => {
  const run = await working();
  try {
    await run.call('read_objects', { ids: ['plan'] });
    await run.call('read_objects', { ids: ['budget'] });
    await run.call('read_objects', { ids: ['origin'] });
    expect(run.badge()).toEqual(run.on('plan'));
    expect(run.badge(1.2 * SECOND)).toEqual(run.on('budget'));
    expect(run.badge(2.4 * SECOND)).toEqual(run.on('origin'));
  } finally { await run.close(); }
});

test('a long burst of steps does not leave the badge far behind the agent', async () => {
  const run = await working();
  try {
    for (let i = 0; i < 20; i++) await run.call('read_objects', { ids: [i % 2 ? 'plan' : 'budget'] });
    await run.call('read_objects', { ids: ['origin'] });
    expect(run.badge(4.5 * SECOND)).toEqual(run.on('origin'));
  } finally { await run.close(); }
});

test('a step on many objects, on the whole board or outside it shows no badge', async () => {
  const run = await working();
  try {
    for (const [tool, args] of [
      ['read_objects', { ids: ['plan', 'budget'] }],
      ['board_outline', {}],
      ['search_board', { query: 'plan' }],
      ['create_diagram', { basedOn: 1, nodes: [{ ref: 'a', text: 'A' }, { ref: 'b', text: 'B' }] }],
      ['update_objects', { basedOn: 1, objects: [{ id: 'plan', text: 'x' }, { id: 'budget', text: 'y' }] }],
      ['read_objects', { ids: ['gone'] }],
    ] as const) {
      await run.call('read_objects', { ids: ['origin'] });
      expect(run.badge(10 * SECOND), tool).toEqual(run.on('origin'));
      await run.call(tool, args);
      expect(run.badge(20 * SECOND), tool).toEqual([]);
    }
    await run.call('read_objects', { ids: ['origin'] });
    run.native();
    expect(run.badge(20 * SECOND)).toEqual([]);
  } finally { await run.close(); }
});

test('an object the agent adds takes the badge once it is on the board', async () => {
  const run = await working();
  try {
    const reply = await run.call('add_objects', { basedOn: run.store.revision, objects: [{ type: 'note', x: 400, y: 0, text: 'New' }] });
    const added = (reply.body as { created: string[] }).created[0]!;
    expect(run.badge()).toEqual(run.on(added));
  } finally { await run.close(); }
});

test.each(['completed', 'failed', 'interrupted'] as const)('the badge goes when the run has %s, after a short step has been seen', async status => {
  const run = await working();
  try {
    await run.call('read_objects', { ids: ['plan'] });
    run.end(status === 'failed' ? { status, code: 'runtime_error', explanation: 'No.' } : { status, explanation: 'Done.' });
    await run.sessions.idle();
    expect(run.badge()).toEqual(run.on('plan'));
    expect(run.badge(1.2 * SECOND)).toEqual([]);
  } finally { await run.close(); }
});

test('when the run ends, steps still waiting are skipped to the last, so the badge is gone within two seconds', async () => {
  const run = await working();
  try {
    for (const id of ['plan', 'budget', 'origin', 'budget']) await run.call('read_objects', { ids: [id] });
    run.end({ status: 'failed', code: 'runtime_error', explanation: 'No.' });
    await run.sessions.idle();
    expect(run.badge()).toEqual(run.on('plan'));
    expect(run.badge(1.2 * SECOND)).toEqual(run.on('budget'));
    expect(run.badge(2.1 * SECOND)).toEqual([]);
  } finally { await run.close(); }
});

test('adding several objects shows no badge, even when only one has a ref', async () => {
  const run = await working();
  try {
    const note = (x: number) => ({ type: 'note', x, y: 400, text: 'New' });
    for (const args of [
      { objects: [{ ...note(0), ref: 'a' }, note(300), note(600)] },
      { objects: [{ ...note(900), ref: 'b' }], arrows: [{ from: { x: 0, y: 700 }, to: { x: 200, y: 700 } }] },
    ]) {
      await run.call('read_objects', { ids: ['plan'] });
      const reply = await run.call('add_objects', { basedOn: run.store.revision, ...args });
      expect(reply.status).toBe(200);
      expect(run.badge(20 * SECOND)).toEqual([]);
    }
  } finally { await run.close(); }
});
