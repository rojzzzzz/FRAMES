import { expect, test, vi } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import { callAgentTool } from '../src/server/agent';
import { mkdir, rm } from 'node:fs/promises';
import { ProjectStore } from '../src/server/store';
import { agentTasks } from '../src/domain/agent-task';
import { cleanup, object, project } from './helpers';

type Run = { agent: string; payload: MentionPayload };

/** A fake agent that records each payload and finishes when the test releases it. */
function fakeAgent(name: string, runs: Run[], gates: Map<string, Promise<AgentOutcome>> = new Map()): AgentAdapter {
  return {
    async open() {
      return {
        async run(payload, context) {
          runs.push({ agent: name, payload: payload as MentionPayload });
          return gates.get(context.requestId) ?? { status: 'completed', explanation: `${name} answered.` };
        },
      };
    },
  };
}

async function setup(adapters: Record<string, AgentAdapter>, origin = object('origin')) {
  const folder = await project('Mention dispatch ');
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: origin }] });
  const sessions = new AgentSessions(store, connectAgents(adapters));
  await sessions.connect();
  const id = (name: string) => Object.values(store.read().participants).find(actor => actor.name === name)!.id;
  let count = 0;
  /** A guest saves a message the way the browser does, then the host sees the saved change. */
  const say = async (text: string, mentions: string[], author = 'browser-guest', selection: string[] = [], replyTo?: string) => {
    const messageId = `message-${++count}`;
    const started = store.read().discussions.length > 0;
    const request = { id: `save-${count}`, commands: [started
      ? { type: 'reply' as const, discussionId: 'thread', message: { id: messageId, text, mentions, selection, replyTo } }
      : { type: 'discuss' as const, discussion: { id: 'thread', objectId: 'origin', message: { id: messageId, text, mentions, selection } } }] };
    await store.change(request, author);
    await sessions.dispatchMentions(request, author);
    return messageId;
  };
  return { folder, store, sessions, id, say };
}

test('connected agents join the board so collaborators can mention them', async () => {
  const runs: Run[] = [];
  const { folder, store } = await setup({ 'Claude Code': fakeAgent('Claude Code', runs), Codex: fakeAgent('Codex', runs) });
  try {
    expect(Object.values(store.read().participants).filter(actor => actor.kind === 'agent').map(actor => actor.name).sort()).toEqual(['Claude Code', 'Codex']);
  } finally { await store.idle(); await cleanup(folder); }
});

test('a guest mentioning a connected agent starts one task with the mention payload', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({ 'Claude Code': fakeAgent('Claude Code', runs), Codex: fakeAgent('Codex', runs) });
  try {
    const ask = await say('@Claude Code explain this', [id('Claude Code')]);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['completed']);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: 'Claude Code', payload: { request: { id: ask, taskId: ask, text: '@Claude Code explain this', agent: 'Claude Code' } } });
    expect(store.read().discussions[0].messages.at(-1)).toMatchObject({ text: 'Claude Code answered.', authorId: id('Claude Code') });

    // Saving the same request again, a person-only mention, and the agent's own reply start nothing.
    await sessions.dispatchMentions({ id: 'save-1', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: ask, text: 'x', mentions: [] } } }] }, 'browser-guest');
    await say('@Host please check', [store.read().ownerId]);
    await sessions.idle();
    expect(runs).toHaveLength(1);
  } finally { await store.idle(); await cleanup(folder); }
});

test('dispatch uses the saved message and its first connected agent, regardless of submitted mention fields', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id } = await setup({ 'Claude Code': fakeAgent('Claude Code', runs), Codex: fakeAgent('Codex', runs) });
  try {
    await store.change({ id: 'save', commands: [{ type: 'discuss', discussion: {
      id: 'thread', objectId: 'origin', message: {
        id: 'ask', text: '@Host @Codex @Claude Code check this', mentions: [store.read().ownerId, id('Codex'), id('Claude Code')],
      },
    } }] }, 'browser-guest');
    const submitted = { commands: [null, { type: 'reply', discussionId: 'thread', message: { id: 'ask', mentions: [id('Claude Code')] } }] };
    await sessions.dispatchMentions(submitted, store.read().ownerId);
    await sessions.idle();
    expect(runs).toEqual([]);
    await sessions.dispatchMentions(submitted, 'browser-guest');
    await sessions.idle();
    expect(runs).toMatchObject([{ agent: 'Codex', payload: { request: { id: 'ask', text: '@Host @Codex @Claude Code check this', agent: 'Codex' } } }]);
    await sessions.dispatchMentions(submitted, 'browser-guest');
    await sessions.idle();
    expect(runs).toHaveLength(1);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('a mention in a reply gives the agent the exact message it answers', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({ Codex: fakeAgent('Codex', runs) });
  try {
    const source = await say('Use the launch checklist.', []);
    await say('Separate point.', []);
    await say('@Codex elaborate', [id('Codex')], 'browser-guest', [], source);
    await sessions.idle();
    expect(runs).toHaveLength(1);
    expect(runs[0].payload.request).toMatchObject({
      text: '@Codex elaborate',
      replyTo: { id: source, text: 'Use the launch checklist.', from: store.read().participants['browser-guest'].name },
    });
  } finally { await store.idle(); await cleanup(folder); }
});

test('one agent queues its requests while another agent works in parallel', async () => {
  const runs: Run[] = [];
  let release!: (outcome: AgentOutcome) => void;
  const gates = new Map([['message-1', new Promise<AgentOutcome>(resolve => { release = resolve; })]]);
  const { folder, store, sessions, id, say } = await setup({ 'Claude Code': fakeAgent('Claude Code', runs, gates), Codex: fakeAgent('Codex', runs) });
  try {
    await say('@Claude Code first', [id('Claude Code')]);
    await say('@Claude Code second', [id('Claude Code')]);
    await say('@Codex meanwhile', [id('Codex')]);
    await expect.poll(() => sessions.progress('origin').map(task => `${task.agentName}:${task.status}`))
      .toEqual(['Claude Code:active', 'Claude Code:queued', 'Codex:completed']);
    release({ status: 'completed', explanation: 'Done first.' });
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['completed', 'completed', 'completed']);
    expect(runs.map(run => run.payload.request.text)).toEqual(['@Claude Code first', '@Codex meanwhile', '@Claude Code second']);
  } finally { release({ status: 'interrupted', explanation: '' }); await store.idle(); await cleanup(folder); }
});

test('objects an agent writes for a mention through its own board tools link back to the request', async () => {
  const writer: AgentAdapter = {
    async open() {
      return {
        async run(payload, context) {
          const { request, board } = payload as MentionPayload;
          // As an MCP client does: its own request ID, with the task ID from the payload.
          await callAgentTool(store, 'Codex', { requestId: 'mcp-1', taskId: request.taskId, tool: 'add_objects',
            arguments: { basedOn: board.revision, objects: [{ type: 'note', text: 'Findings', x: 400, y: 100 }] } });
          void context;
          return { status: 'completed', explanation: 'Added findings.' };
        },
      };
    },
  };
  const { folder, store, sessions, id, say } = await setup({ Codex: writer });
  try {
    const ask = await say('@Codex research this', [id('Codex')]);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['completed']);
    const board = store.read(), findings = board.objects.find(item => item.content.text === 'Findings')!;
    const task = agentTasks(board).get(ask)!;
    expect(task.created).toEqual([findings.id]);
    expect(task.discussion.origin.objectId).toBe('origin');
  } finally { await store.idle(); await cleanup(folder); }
});

test('a mention whose board context cannot be read fails visibly in the discussion', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({ Codex: fakeAgent('Codex', runs) });
  try {
    const attached = await callAgentTool(store, 'Writer', { requestId: 'attach-notes', tool: 'attach_asset', arguments: { basedOn: store.revision, name: 'notes.md', text: '# Notes' } });
    const doc = (attached.body as { objectId: string }).objectId;
    // The document's file can no longer be read, so FRAMES cannot gather the context.
    const file = store.registeredAsset(store.read().objects.find(item => item.id === doc)!.content.assetId as string)!.file;
    await rm(file); await mkdir(file);
    await say('@Codex summarize these notes', [id('Codex')], 'browser-guest', [doc]);
    await expect.poll(() => sessions.progress('origin').map(task => task.status)).toEqual(['failed']);
    expect(runs).toHaveLength(0);
    expect(store.read().discussions[0].messages.at(-1)).toMatchObject({ authorId: id('Codex'), text: expect.stringContaining('could not gather') });
  } finally { await store.idle(); await cleanup(folder); }
});

test('a board discussion mention can read the whole board and posts its result in the same discussion', async () => {
  const runs: Run[] = [];
  const reader: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const payload = raw as MentionPayload;
    runs.push({ agent: 'Codex', payload });
    const reply = await call('read_objects', { ids: ['origin', 'other'] });
    expect(reply.body).toMatchObject({ items: [{ id: 'origin' }, { id: 'other' }] });
    return { status: 'completed', explanation: 'Reviewed both notes.' };
  } }; } };
  const { folder, store, sessions, id } = await setup({ Codex: reader });
  try {
    await store.change({ id: 'second-note', commands: [{ type: 'create', object: object('other') }] });
    await store.change({ id: 'first-board-post', commands: [{ type: 'discuss', discussion: {
      id: 'board-thread', objectId: null, message: { id: 'hello', text: 'Review the board', mentions: [] },
    } }] }, 'browser-guest');
    const request = { id: 'ask-board', commands: [{ type: 'discuss' as const, discussion: {
      id: 'stale-thread', objectId: null, message: { id: 'ask', text: '@Codex review both notes', mentions: [id('Codex')] },
    } }] };
    await store.change(request, 'browser-guest');
    await sessions.dispatchMentions(request, 'browser-guest');
    await expect.poll(() => sessions.progress(null).map(task => task.status)).toEqual(['completed']);
    expect(runs).toHaveLength(1);
    expect(runs[0].payload).toMatchObject({ request: { discussionId: 'board-thread' }, origin: null, selection: { items: [] } });
    expect(store.read().discussions[0].messages.at(-1)).toMatchObject({ text: 'Reviewed both notes.', authorId: id('Codex') });
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('a mention finds a connected note and follows bounded outline, search and read results', async () => {
  const detail = 'The launch window opens at 09:30 UTC.';
  const noteIds = Array.from({ length: 199 }, (_, index) => 'note-' + index);
  const run = vi.fn<Awaited<ReturnType<AgentAdapter['open']>>['run']>(async (raw, { call }) => {
    const payload = raw as MentionPayload;
    const origin = payload.origin as { id: string };
    expect(payload).toMatchObject({ origin: { id: 'origin', type: 'shape' }, selection: { items: [] } });
    expect(JSON.stringify(payload)).not.toContain(detail);
    expect(JSON.stringify(payload)).not.toContain('rollout-window');

    const first = await call('board_outline', {});
    expect(first.status).toBe(200);
    const { entries, revision, next } = first.body as { entries: { id: string }[]; revision: number; next: string };
    expect(entries.map(entry => entry.id)).toEqual(['origin', ...Array.from({ length: 199 }, (_, index) => `note-${index}`)]);
    expect(next).toEqual(expect.any(String));

    const second = await call('board_outline', { cursor: next });
    expect(second.status).toBe(200);
    const continued = second.body as { entries: { id: string; type: string; from?: string; to?: string }[]; next?: string };
    expect(continued).toMatchObject({ revision, entries: [
      { id: 'rollout-window', type: 'note' },
      { id: 'rollout-link', type: 'connector', from: 'origin', to: 'rollout-window' },
    ] });
    expect(continued.next).toBeUndefined();
    expect(JSON.stringify(second.body)).not.toContain(detail);

    const connector = continued.entries.find(entry => entry.type === 'connector' && entry.from === origin.id);
    expect(connector?.to).toBe('rollout-window');

    const query = 'Schedule reference';
    const search = await call('search_board', { query });
    expect(search.status).toBe(200);
    const found = search.body as { entries: { id: string }[]; next: string };
    expect(found.entries.map(entry => entry.id)).toEqual(noteIds.slice(0, 50));
    expect(found.next).toEqual(expect.any(String));
    const remaining = await call('search_board', { query, cursor: found.next });
    expect(remaining.status).toBe(200);
    expect(remaining.body).toMatchObject({ revision, entries: [{ id: noteIds[50] }] });
    expect(remaining.body).not.toHaveProperty('next');

    const ids = [...noteIds.slice(0, 4), connector!.to];
    const read = await call('read_objects', { ids });
    expect(read.status).toBe(200);
    const page = read.body as { items: { id: string }[]; next: string };
    expect(page.items.map(item => item.id)).toEqual(ids.slice(0, 3));
    expect(Buffer.byteLength(JSON.stringify(read.body))).toBeLessThanOrEqual(2_000_000);
    expect(page.next).toEqual(expect.any(String));
    const rest = await call('read_objects', { ids, cursor: page.next });
    expect(rest.status).toBe(200);
    const { items } = rest.body as { items: { id: string; content: { text: string } }[] };
    expect(rest.body).toMatchObject({ revision });
    expect(rest.body).not.toHaveProperty('next');
    expect(items).toMatchObject([{ id: ids[3] }, { id: 'rollout-window', content: { text: `Rollout window\n${detail}` } }]);
    return { status: 'completed', explanation: items[1].content.text };
  });
  const reader: AgentAdapter = { async open() { return { run }; } };
  const { folder, store, sessions, id, say } = await setup({ Codex: reader }, object('origin', 'shape'));
  try {
    await store.change({ id: 'related-work', commands: [
      ...noteIds.map((noteId, index) => ({
        type: 'create' as const,
        object: { ...object(noteId), content: {
          text: index < 51 ? `Schedule reference ${index}\n${index < 4 ? '\u754c'.repeat(180_000) : ''}` : 'Other note',
        } },
      })),
      { type: 'create', object: { ...object('rollout-window'), content: { text: `Rollout window\n${detail}` } } },
      { type: 'connect', connection: {
        id: 'rollout-link', ends: { source: { objectId: 'origin', handle: 'right' }, target: { objectId: 'rollout-window', handle: 'left' } },
        label: 'schedule', style: { stroke: '#26382f', arrow: 'end' },
      } },
    ] });
    await say('@Codex find the rollout window', [id('Codex')]);
    await sessions.idle();
    expect(run).toHaveBeenCalledTimes(1);
    await run.mock.results[0].value;
    expect(sessions.progress('origin').map(task => task.status)).toEqual(['completed']);
    expect(store.read().discussions[0].messages.at(-1)).toMatchObject({
      authorId: id('Codex'), text: `Rollout window\n${detail}`,
    });
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});
