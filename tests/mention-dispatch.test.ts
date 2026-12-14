import { expect, test, vi } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import { callAgentTool } from '../src/server/agent';
import { mkdir, rm } from 'node:fs/promises';
import { ProjectStore } from '../src/server/store';
import { agentTasks } from '../src/domain/agent-task';
import { must, cleanup, object, project  } from './helpers';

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
    const saved = await store.change(request, author);
    await sessions.dispatchMentions(saved.createdMessages);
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
    expect(must(store.read().discussions[0], 'store.read().discussions[0]').messages.at(-1)).toMatchObject({ text: 'Claude Code answered.', authorId: id('Claude Code') });

    // Saving the same request again, a person-only mention, and the agent's own reply start nothing.
    const resaved = { id: 'save-1', commands: [{ type: 'discuss' as const, discussion: { id: 'thread', objectId: 'origin', message: { id: ask, text: '@Claude Code explain this', mentions: [id('Claude Code')], selection: [] } } }] };
    const replay = await store.change(resaved, 'browser-guest');
    await sessions.dispatchMentions(replay.createdMessages);
    await say('@Host please check', [store.read().ownerId]);
    await sessions.idle();
    expect(runs).toHaveLength(1);
  } finally { await store.idle(); await cleanup(folder); }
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
    expect(must(runs[0], 'runs[0]').payload.request).toMatchObject({
      text: '@Codex elaborate',
      replyTo: { id: source, text: 'Use the launch checklist.', from: must(store.read().participants['browser-guest'], 'store.read().participants[\'browser-guest\']').name },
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
    expect(must(store.read().discussions[0], 'store.read().discussions[0]').messages.at(-1)).toMatchObject({ authorId: id('Codex'), text: expect.stringContaining('could not gather') });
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
    const saved = await store.change(request, 'browser-guest');
    await sessions.dispatchMentions(saved.createdMessages);
    await expect.poll(() => sessions.progress(null).map(task => task.status)).toEqual(['completed']);
    expect(runs).toHaveLength(1);
    expect(must(runs[0], 'runs[0]').payload).toMatchObject({ request: { discussionId: 'board-thread' }, origin: null, selection: { items: [] } });
    expect(must(store.read().discussions[0], 'store.read().discussions[0]').messages.at(-1)).toMatchObject({ text: 'Reviewed both notes.', authorId: id('Codex') });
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
    return { status: 'completed', explanation: must(items[1], 'items[1]').content.text };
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
    await must(run.mock.results[0], 'run.mock.results[0]').value;
    expect(sessions.progress('origin').map(task => task.status)).toEqual(['completed']);
    expect(must(store.read().discussions[0], 'store.read().discussions[0]').messages.at(-1)).toMatchObject({
      authorId: id('Codex'), text: `Rollout window\n${detail}`,
    });
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

/** An agent that answers each request with the text it is given for that agent, or a plain answer. */
function handoffAgent(name: string, runs: Run[], says: (request: Run['payload']['request']) => string | undefined): AgentAdapter {
  return { async open() { return { async run(payload) {
    runs.push({ agent: name, payload: payload as MentionPayload });
    return { status: 'completed', explanation: says((payload as MentionPayload).request) ?? `${name} answered.` };
  } }; } };
}
const asks = (runs: Run[]) => runs.map(run => `${run.agent}: ${run.payload.request.text}`);

test('an agent that mentions another agent starts that agent\'s task, like a person\'s mention', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({
    'Claude Code': handoffAgent('Claude Code', runs, () => '@Codex, illustrate this'), Codex: handoffAgent('Codex', runs, () => 'Here is the picture.'),
  });
  try {
    await say('@Claude Code make a picture', [id('Claude Code')]);
    await expect.poll(() => sessions.progress('origin').map(task => `${task.agentName}:${task.status}`)).toEqual(['Claude Code:completed', 'Codex:completed']);
    expect(asks(runs)).toEqual(['Claude Code: @Claude Code make a picture', 'Codex: @Codex, illustrate this']);
    expect(runs[1]!.payload.request).toMatchObject({ from: 'Claude Code', agent: 'Codex' });
    const messages = must(store.read().discussions[0], 'discussion').messages;
    expect(messages.map(message => message.text)).toEqual(['@Claude Code make a picture', '@Codex, illustrate this', 'Here is the picture.']);
    expect(messages[1]!.mentions).toEqual([id('Codex')]);
    expect(messages[2]!.authorId).toBe(id('Codex'));
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('a chain a person started runs two agent hops, and the third mention is posted but starts nothing', async () => {
  const runs: Run[] = [];
  const handoffs: Record<string, string> = { 'Claude Code': '@Codex, illustrate this', Codex: '@Claude Code, caption it' };
  const { folder, store, sessions, id, say } = await setup({
    'Claude Code': handoffAgent('Claude Code', runs, () => handoffs['Claude Code']), Codex: handoffAgent('Codex', runs, () => handoffs['Codex']),
  });
  try {
    await say('@Claude Code make a picture', [id('Claude Code')]);
    await expect.poll(async () => { await sessions.idle(); return sessions.queue(); }).toEqual({ queued: 0, active: 0 });
    // Person to Claude Code is hop 0. Claude Code to Codex is hop 1 and Codex to Claude Code is hop 2.
    expect(asks(runs)).toEqual(['Claude Code: @Claude Code make a picture', 'Codex: @Codex, illustrate this', 'Claude Code: @Claude Code, caption it']);
    // Claude Code's second answer mentions Codex a third time: it is saved and starts nothing.
    const messages = must(store.read().discussions[0], 'discussion').messages;
    expect(messages.map(message => message.text)).toEqual(['@Claude Code make a picture', '@Codex, illustrate this', '@Claude Code, caption it', '@Codex, illustrate this']);
    expect(sessions.progress('origin')).toHaveLength(3);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('a person\'s next message starts a new chain with its own two hops', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({
    'Claude Code': handoffAgent('Claude Code', runs, () => '@Codex, illustrate this'), Codex: handoffAgent('Codex', runs, () => '@Claude Code, caption it'),
  });
  try {
    const settle = () => expect.poll(async () => { await sessions.idle(); return sessions.queue(); }).toEqual({ queued: 0, active: 0 });
    await say('@Claude Code first', [id('Claude Code')]); await settle();
    await say('@Claude Code second', [id('Claude Code')]); await settle();
    expect(runs).toHaveLength(6);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('an agent that mentions itself starts no task', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({ 'Claude Code': handoffAgent('Claude Code', runs, () => 'I will keep going, @Claude Code.'), Codex: fakeAgent('Codex', runs) });
  try {
    await say('@Claude Code go', [id('Claude Code')]);
    await expect.poll(async () => { await sessions.idle(); return sessions.queue(); }).toEqual({ queued: 0, active: 0 });
    expect(asks(runs)).toEqual(['Claude Code: @Claude Code go']);
    expect(must(store.read().discussions[0], 'discussion').messages.at(-1)).toMatchObject({ text: 'I will keep going, @Claude Code.' });
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

test('an answer that did not complete hands nothing over, even when it names an agent', async () => {
  const runs: Run[] = [];
  const failing: AgentAdapter = { async open() { return { async run() { return { status: 'failed', code: 'runtime_error', explanation: 'Could not reach @Codex.' }; } }; } };
  const { folder, store, sessions, id, say } = await setup({ 'Claude Code': failing, Codex: fakeAgent('Codex', runs) });
  try {
    await say('@Claude Code go', [id('Claude Code')]);
    await expect.poll(async () => { await sessions.idle(); return sessions.queue(); }).toEqual({ queued: 0, active: 0 });
    expect(runs).toHaveLength(0);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

/** Saves an agent's answer to `requestId` the way FRAMES does, without running any agent. */
const saveAnswer = (store: ProjectStore, agent: string, requestId: string, id: string, text: string, mentions: string[]) =>
  store.changeAgent(agent, async () => ({ result: undefined, profile: { name: agent, kind: 'agent' }, request: {
    id, taskId: requestId, commands: [{ type: 'reply', discussionId: 'thread', message: { id, text, mentions } }],
  } }));

/** A host that restarted: a new store reads the saved board, and new sessions know nothing of the chain. */
async function restart(folder: string, agents: Record<string, AgentAdapter>) {
  const reopened = await ProjectStore.open(folder), sessions = new AgentSessions(reopened, connectAgents(agents));
  await sessions.connect();
  const created = (messageId: string) => [{ discussionId: 'thread', message: must(reopened.read().discussions[0]!.messages.find(message => message.id === messageId), messageId) }];
  return { reopened, sessions, created };
}

test('a restarted host starts the second hop from the saved board, once, however often the message is replayed', async () => {
  const runs: Run[] = [];
  const agents = () => ({ 'Claude Code': handoffAgent('Claude Code', runs, () => 'Done.'), Codex: handoffAgent('Codex', runs, () => 'Done.') });
  const { folder, store, id } = await setup(agents());
  try {
    await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'message-1', text: '@Claude Code start', mentions: [id('Claude Code')] } } }] }, 'browser-guest');
    await saveAnswer(store, id('Claude Code'), 'message-1', 'a1', '@Codex, one', [id('Codex')]);
    await saveAnswer(store, id('Codex'), 'a1', 'a2', '@Claude Code, two', [id('Claude Code')]);
    await store.idle();
    const first = await restart(folder, agents());
    await first.sessions.dispatchMentions(first.created('a2'));
    await first.sessions.dispatchMentions(first.created('a2'));
    await first.sessions.idle();
    expect(asks(runs)).toEqual(['Claude Code: @Claude Code, two']);
    // Another restart finds the saved result and does not run the request again.
    const second = await restart(folder, agents());
    await second.sessions.dispatchMentions(second.created('a2'));
    await second.sessions.idle();
    expect(runs).toHaveLength(1);
    await first.reopened.idle(); await second.reopened.idle();
  } finally { await store.idle(); await cleanup(folder); }
});

test('a restarted host still stops the third hop, because the chain is read from the saved board', async () => {
  const runs: Run[] = [];
  const agents = () => ({ 'Claude Code': handoffAgent('Claude Code', runs, () => 'Done.'), Codex: handoffAgent('Codex', runs, () => 'Done.') });
  const { folder, store, id } = await setup(agents());
  try {
    await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'message-1', text: '@Claude Code start', mentions: [id('Claude Code')] } } }] }, 'browser-guest');
    await saveAnswer(store, id('Claude Code'), 'message-1', 'a1', '@Codex, one', [id('Codex')]);
    await saveAnswer(store, id('Codex'), 'a1', 'a2', '@Claude Code, two', [id('Claude Code')]);
    await saveAnswer(store, id('Claude Code'), 'a2', 'a3', '@Codex, three', [id('Codex')]);
    await store.idle();
    const { reopened, sessions, created } = await restart(folder, agents());
    await sessions.dispatchMentions(created('a3'));
    await sessions.idle();
    expect(runs).toHaveLength(0);
    await reopened.idle();
  } finally { await store.idle(); await cleanup(folder); }
});

test('an agent\'s reply starts a task only for an @Name that stands alone, not for an address that ends in an agent\'s name or a person who shares its first word', async () => {
  const runs: Run[] = [];
  const { folder, store, sessions, id, say } = await setup({
    'Claude Code': handoffAgent('Claude Code', runs, request => request.text.includes('start') ? 'Write to support@Codex.io, and ask @Codex Lee about it.' : undefined), Codex: fakeAgent('Codex', runs),
  });
  try {
    await store.change({ id: 'lee', commands: [{ type: 'rename', participantId: 'browser-guest', name: 'Codex Lee' }] }, 'browser-guest');
    await say('@Claude Code start', [id('Claude Code')]);
    await expect.poll(async () => { await sessions.idle(); return sessions.queue(); }).toEqual({ queued: 0, active: 0 });
    expect(asks(runs)).toEqual(['Claude Code: @Claude Code start']);
    expect(must(store.read().discussions[0], 'discussion').messages.at(-1)!.mentions).toEqual([]);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});
