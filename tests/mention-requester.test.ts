import { expect, test } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

/** Saves `@Claude Code` mentions from the host and from a guest, with Claude handing the host's request to Codex, and records who each run answered. */
async function requesters() {
  const folder = await project('Requesters ');
  try {
    const store = await ProjectStore.open(folder);
    const seen: Record<string, string | undefined> = {};
    const adapter = (name: string): AgentAdapter => ({ async open() { return { async run(payload, context) {
      const text = (payload as { request: { text: string } }).request.text;
      seen[`${name}: ${text}`] = (context as { requester?: string }).requester;
      return { status: 'completed', explanation: name === 'Claude Code' && text.includes('hand over') ? `@Codex ${text.replace('@Claude Code ', '')}` : 'done' };
    } }; } });
    const sessions = new AgentSessions(store, connectAgents({ 'Claude Code': adapter('Claude Code'), Codex: adapter('Codex') }));
    await sessions.connect();
    await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('origin') } }] });
    const board = store.read();
    const claude = Object.values(board.participants).find(actor => actor.name === 'Claude Code')!;
    const ask = async (id: string, text: string, by: string) => {
      const saved = await store.change({ id: `save-${id}`, commands: [{ type: 'discuss', discussion: { id: `thread-${id}`, objectId: 'origin', message: { id, text: `@Claude Code ${text}`, mentions: [claude.id] } } }] }, by);
      await sessions.dispatchMentions(saved.createdMessages);
      await sessions.idle();
    };
    await ask('one', 'from the host', store.ownerId);
    await ask('two', 'from a guest', 'browser-guest');
    await ask('three', 'hand over from the host', store.ownerId);
    await ask('four', 'hand over from a guest', 'browser-guest');
    await sessions.idle(); await store.idle();
    return seen;
  } finally { await cleanup(folder); }
}

test('a mention tells the adapter whether the host or a guest asked, and a hand-off keeps who started the chain', async () => {
  expect(await requesters()).toEqual({
    'Claude Code: @Claude Code from the host': 'host', 'Claude Code: @Claude Code from a guest': 'guest',
    'Claude Code: @Claude Code hand over from the host': 'host', 'Claude Code: @Claude Code hand over from a guest': 'guest',
    'Codex: @Codex hand over from the host': 'host', 'Codex: @Codex hand over from a guest': 'guest',
  });
});

test('a task posted to the agent route counts as the host\'s only when a person at the host asked, and the secret proves nothing', async () => {
  const folder = await project('Requesters route ');
  try {
    const store = await ProjectStore.open(folder);
    const seen: Record<string, string | undefined> = {};
    const sessions = new AgentSessions(store, connectAgents({ Codex: { async open() { return { async run(payload, context) {
      seen[(payload as { messageId: string }).messageId] = (context as { requester?: string }).requester;
      return { status: 'completed', explanation: 'done' };
    } }; } } }));
    await sessions.connect();
    const codex = Object.values(store.read().participants).find(actor => actor.name === 'Codex')!;
    const say = (id: string, by: string) => store.change({ id: `save-${id}`, commands: [{ type: 'discuss', discussion: { id: 'board-thread', objectId: null, message: { id, text: '@Codex help', mentions: [codex.id] } } }] }, by);
    await store.change({ id: 'join', commands: [{ type: 'rename', participantId: 'browser-guest', name: 'Guest' }] }, 'browser-guest');
    await say('by-host', store.ownerId); await say('by-guest', 'browser-guest');
    for (const id of ['by-host', 'by-guest']) sessions.dispatch('Codex', { discussionId: 'board-thread', requestId: id, payload: { messageId: id } });
    await sessions.idle();
    expect(seen).toEqual({ 'by-host': 'host', 'by-guest': 'guest' });
  } finally { await cleanup(folder); }
});
