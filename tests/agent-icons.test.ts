import { expect, test } from 'vitest';
import { AgentSessions, type AgentAdapter } from '../src/server/agent-sessions';
import { agentId } from '../src/server/agent';
import { openAgentSettings } from '../src/server/agent-settings';
import { ProjectStore } from '../src/server/store';
import { freeIcon } from '../src/domain/participant-icons';
import { must, cleanup, project  } from './helpers';

const session: AgentAdapter['open'] = async () => ({ async run() { return { status: 'completed', explanation: '' }; } });
const logos: Record<string, string> = { 'Claude Code': 'agents/claude-code', Codex: 'agents/codex' };
const adapter: AgentAdapter = { agents: ['Claude Code', 'Codex'], open: session, agentIcon: name => logos[name] };

test('Claude Code and Codex join with their own logo and leave the human icons free', async () => {
  const folder = await project();
  try {
    const store = await ProjectStore.open(folder);
    await new AgentSessions(store, adapter).connect();
    const board = store.read();
    expect(must(board.participants[agentId(board.id, 'Claude Code')], 'board.participants[agentId(board.id, \'Claude Code\')]').icon).toBe('agents/claude-code');
    expect(must(board.participants[agentId(board.id, 'Codex')], 'board.participants[agentId(board.id, \'Codex\')]').icon).toBe('agents/codex');
    expect(must(board.participants[board.ownerId], 'board.participants[board.ownerId]').icon).toBe('stamps/star');
    expect(freeIcon(board.participants)).toBe('stamps/bolt');
  } finally { await cleanup(folder); }
});

test('an agent that joined with a human icon switches to its logo and frees that icon', async () => {
  const folder = await project();
  try {
    const store = await ProjectStore.open(folder);
    const id = agentId(store.boardId, 'Codex');
    await store.change({ id: 'old', commands: [{ type: 'rename', participantId: id, name: 'Codex' }] }, id, { name: 'Codex', kind: 'agent' });
    expect(must(store.read().participants[id], 'store.read().participants[id]').icon).toBe('stamps/bolt');

    await new AgentSessions(store, adapter).connect();

    const board = store.read();
    expect(must(board.participants[id], 'board.participants[id]').icon).toBe('agents/codex');
    expect(freeIcon(board.participants)).toBe('stamps/bolt');
    const restarted = await ProjectStore.open(folder);
    expect(must(restarted.read().participants[id], 'restarted.read().participants[id]').icon).toBe('agents/codex');
  } finally { await cleanup(folder); }
});

test('an agent without a logo keeps taking a human icon', async () => {
  const folder = await project();
  try {
    const store = await ProjectStore.open(folder);
    await new AgentSessions(store, { agents: ['Helper'], open: session }).connect();
    expect(must(store.read().participants[agentId(store.boardId, 'Helper')], 'store.read().participants[agentId(store.boardId, \'Helper\')]').icon).toBe('stamps/bolt');
  } finally { await cleanup(folder); }
});

test('the host settings give each enabled agent the logo of its product, even under another name', async () => {
  const folder = await project();
  try {
    const kind = (product: string) => ({ product, name: product, models: () => [], adapter: () => ({ open: session }) });
    const agents = await openAgentSettings(folder, { 'claude-code': kind('Claude Code'), codex: kind('Codex') });
    await agents.settings!.update({ agents: [{ id: 'codex', enabled: true, name: 'Ada', model: 'default' }] });
    expect(agents.agentIcon!('ada')).toBe('agents/codex');
    expect(agents.agentIcon!('Claude Code')).toBe('agents/claude-code');
    expect(agents.agentIcon!('Nobody')).toBeUndefined();
  } finally { await cleanup(folder); }
});
