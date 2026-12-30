import { expect, test } from 'vitest';
import { once } from 'node:events';
import { boardAgents, parseAgentsHeader } from '../src/client/object-runs';
import { mentionSuggestions } from '../src/client/past-members-text';
import type { Board } from '../src/domain/board';
import { openAgentSettings, type AgentKind } from '../src/server/agent-settings';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const kind = (product: string): AgentKind => ({ product, name: product, models: () => [], adapter: () => ({
  async open() { return { async run() { return { status: 'completed', explanation: `${product} answered.` }; } }; },
}) });

/** A host with the two agents off, the board as its Host and a guest reach it, and the @ list as a browser builds it. */
async function host(person?: string) {
  const folder = await project();
  const store = await ProjectStore.open(folder);
  if (person) await store.change({ id: 'name-host', commands: [{ type: 'rename', participantId: store.ownerId, name: person }] });
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'current-agents', folder, 'secret', await openAgentSettings(folder, { 'claude-code': kind('Claude Code'), codex: kind('Codex') }), sharing);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const port = (server.address() as { port: number }).port, url = `http://127.0.0.1:${port}`;
  sharing.publicOrigin = `http://localhost:${port}`;
  const change = async (agents: [id: 'claude-code' | 'codex', name: string, enabled: boolean][]) => {
    const response = await fetch(url + '/api/agent-settings', { method: 'PUT', headers: { Origin: url, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' },
      body: JSON.stringify({ agents: agents.map(([id, name, enabled]) => ({ id, name, enabled, model: 'default' })) }) });
    expect(response.status).toBe(200);
  };
  const poll = async (origin = url) => {
    const response = await fetch(origin + '/api/board');
    const header = response.headers.get('X-Frames-Agents'), board = await response.json() as Board;
    const current = boardAgents(board, parseAgentsHeader(header).agents);
    return {
      board,
      sent: header === null ? {} : JSON.parse(decodeURIComponent(header)) as object,
      offered: mentionSuggestions(board.participants, '', new Set(), new Set(), new Set(current.map(actor => actor.id))).filter(actor => actor.kind === 'agent').map(actor => actor.name),
      picker: current.map(actor => actor.name),
    };
  };
  const close = async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); await cleanup(folder); };
  return { store, change, poll, guest: () => poll(sharing.publicOrigin), close };
}

test('after agents are renamed and one is turned off, the @ list offers only the agents on now, under their current names', async () => {
  const { change, poll, guest, close } = await host();
  try {
    await change([['claude-code', 'Claude Code', true], ['codex', 'Codex', true]]);
    expect((await poll()).offered).toEqual(['Claude Code', 'Codex']);

    await change([['claude-code', 'Claude', true], ['codex', 'Chatgpt', true]]);
    expect((await poll()).offered).toEqual(['Claude', 'Chatgpt']);

    await change([['codex', 'Chatgpt', false]]);
    const after = await poll();
    expect(after.offered).toEqual(['Claude']);
    // Everyone who ever wrote keeps their name and icon on the board.
    const agents = Object.values(after.board.participants).filter(actor => actor.kind === 'agent');
    expect(agents.map(actor => [actor.name, actor.icon])).toEqual([['Claude Code', 'agents/claude-code'], ['Codex', 'agents/codex'], ['Claude', 'agents/claude-code'], ['Chatgpt', 'agents/codex']]);
    // A guest hears the names and nothing about how the host set the agents up.
    const seen = await guest();
    expect(seen.offered).toEqual(['Claude']);
    expect(seen.sent).toEqual({ agents: ['Claude'] });

    await change([['claude-code', 'Claude', false]]);
    expect((await poll()).offered).toEqual([]);
  } finally { await close(); }
});

test('an agent whose name a person already uses is offered under the name the board gave it', async () => {
  const { change, poll, close } = await host('Codex');
  try {
    await change([['codex', 'Codex', true]]);
    const seen = await poll();
    expect(seen.offered).toEqual(['Codex (agent)']);
    expect(seen.picker).toEqual(['Codex (agent)']);
  } finally { await close(); }
});

test('a rename that only changes letter case shows under the new spelling, on the same participant', async () => {
  const { change, poll, close } = await host();
  try {
    await change([['codex', 'Chatgpt', true]]);
    await change([['codex', 'ChatGPT', true]]);
    expect((await poll()).offered).toEqual(['ChatGPT']);
    await change([['codex', 'Chatgpt', true]]);
    const seen = await poll();
    expect(seen.offered).toEqual(['Chatgpt']);
    expect(Object.values(seen.board.participants).filter(actor => actor.kind === 'agent')).toHaveLength(1);
  } finally { await close(); }
});
