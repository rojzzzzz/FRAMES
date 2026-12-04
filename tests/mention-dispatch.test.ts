import { expect, test } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import { callAgentTool } from '../src/server/agent';
import { mkdir, rm } from 'node:fs/promises';
import { ProjectStore } from '../src/server/store';
import { generatedObjectSources } from '../src/client/discussion';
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

async function setup(adapters: Record<string, AgentAdapter>) {
  const folder = await project('Mention dispatch ');
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: object('origin') }] });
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
    expect(generatedObjectSources(board).get(findings.id)).toEqual({ objectId: 'origin', requestId: ask });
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
