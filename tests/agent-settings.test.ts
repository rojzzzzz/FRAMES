import { expect, test } from 'vitest';
import { once } from 'node:events';
import { openAgentSettings, type AgentCatalog, type AgentKind, type RunSettings } from '../src/server/agent-settings';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import type { AgentAdapter } from '../src/server/agent-sessions';
import { must, cleanup, hostHeaders, project } from './helpers';

/** Two agents whose adapters remember the run settings FRAMES gives them. */
function catalog() {
  const runs: Record<string, RunSettings> = {};
  const adapter = (kind: string) => (settings: RunSettings): AgentAdapter => {
    runs[kind] = settings;
    return { async open() { return { async run() { return { status: 'completed', explanation: kind }; } }; } };
  };
  const agents: AgentCatalog = {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }], adapter: adapter('claude-code') },
    codex: { product: 'Codex', name: 'Codex', models: async () => [{ id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' }], adapter: adapter('codex') },
  };
  return { agents, runs };
}

test('a new project lists every agent turned off under its product name, using its own model', async () => {
  const folder = await project();
  try {
    const agents = await openAgentSettings(folder, catalog().agents);

    expect(agents.agents).toEqual([]);
    expect(await agents.settings!.read()).toEqual({ agents: [
      { id: 'claude-code', product: 'Claude Code', enabled: false, name: 'Claude Code', model: 'default', effort: 'default', speed: 'default', connectors: { mode: 'off', ids: [] }, guestConnectors: { mode: 'off', ids: [] }, guestWeb: false, models: [{ id: 'default', label: 'Default' }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }] },
      { id: 'codex', product: 'Codex', enabled: false, name: 'Codex', model: 'default', effort: 'default', speed: 'default', connectors: { mode: 'off', ids: [] }, guestConnectors: { mode: 'off', ids: [] }, guestWeb: false, models: [{ id: 'default', label: 'Default' }, { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' }] },
    ] });
  } finally { await cleanup(folder); }
});

test('the host enables, renames and picks a model for an agent, which runs with it and keeps it after a restart', async () => {
  const folder = await project();
  try {
    const { agents: kinds, runs } = catalog();
    const agents = await openAgentSettings(folder, kinds);

    const saved = await agents.settings!.update({ agents: [{ id: 'codex', enabled: true, name: 'Ada', model: 'gpt-6.2-astra' }] });

    expect(saved).toMatchObject({ agents: [{ id: 'claude-code', enabled: false }, { id: 'codex', enabled: true, name: 'Ada', model: 'gpt-6.2-astra' }] });
    expect(agents.agents).toEqual(['Ada']);
    expect(must(runs['codex'], 'runs.codex')()).toEqual({ model: 'gpt-6.2-astra' });
    expect(must(runs['claude-code'], 'runs[\'claude-code\']')()).toEqual({});
    const session = await agents.open({ boardId: 'board', agentId: 'agent', name: 'ada' });
    expect(await session.run({}, { requester: 'host', requestId: 'r', taskId: 't', call: async () => ({ status: 200, body: {} }) })).toEqual({ status: 'completed', explanation: 'codex' });

    const restarted = await openAgentSettings(folder, catalog().agents);
    expect(restarted.agents).toEqual(['Ada']);
    expect(await restarted.settings!.read()).toMatchObject({ agents: [{ enabled: false }, { enabled: true, name: 'Ada', model: 'gpt-6.2-astra' }] });
  } finally { await cleanup(folder); }
});

test('a disabled agent can no longer be opened, and choosing the default model runs the agent without one', async () => {
  const folder = await project();
  try {
    const { agents: kinds, runs } = catalog();
    const agents = await openAgentSettings(folder, kinds);
    await agents.settings!.update({ agents: [{ id: 'claude-code', enabled: true, name: 'Claude Code', model: 'opus' }] });

    await agents.settings!.update({ agents: [{ id: 'claude-code', enabled: false, name: 'Claude Code', model: 'default' }] });

    expect(agents.agents).toEqual([]);
    expect(must(runs['claude-code'], 'runs[\'claude-code\']')()).toEqual({});
    await expect(agents.open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' })).rejects.toThrow();
  } finally { await cleanup(folder); }
});

test.each([false, true])('a guest cannot start a renamed Codex adapter with Web for guests set to %s', async guestWeb => {
  const folder = await project();
  try {
    let starts = 0;
    const { agents: kinds } = catalog();
    kinds['codex']!.adapter = () => ({ async open() {
      starts++;
      return { async run() { return { status: 'completed', explanation: 'Hello.' }; } };
    } });
    const agents = await openAgentSettings(folder, kinds);
    await agents.settings!.update({ agents: [{ id: 'codex', enabled: true, name: 'Ada', model: 'default', guestWeb }] });
    const session = await agents.open({ boardId: 'board', agentId: 'agent', name: 'Ada' });
    const context = { requestId: 'request', taskId: 'task', call: async () => ({ status: 200, body: {} }) };

    expect(await session.run({}, { ...context, requester: 'guest' })).toEqual({
      status: 'failed', code: 'guest_codex_unavailable',
      explanation: 'Codex is available only to the host.',
    });
    expect(starts).toBe(0);
    expect(await session.run({}, { ...context, requester: 'host' })).toEqual({ status: 'completed', explanation: 'Hello.' });
    expect(starts).toBe(1);
  } finally { await cleanup(folder); }
});

test.each([
  [{ agents: [{ id: 'codex', enabled: true, name: 'Claude Code', model: 'default' }] }, 'Give each agent a different name.'],
  [{ agents: [{ id: 'codex', enabled: true, name: '@Codex', model: 'default' }] }, 'Names have up to 40 characters and no @ or line breaks.'],
  [{ agents: [{ id: 'codex', enabled: true, name: 'Codex', model: 'gpt-0' }] }, 'Choose one of the Codex models.'],
  [{ agents: [{ id: 'gemini', enabled: true, name: 'Gemini', model: 'default' }] }, 'Choose one of the listed agents.'],
  [{ agents: 'all' }, 'Send the agents to change.'],
])('refuses settings it cannot use, and keeps the saved ones: %j', async (input, problem) => {
  const folder = await project();
  try {
    const agents = await openAgentSettings(folder, catalog().agents);
    const before = await agents.settings!.read();

    expect(await agents.settings!.update(input)).toEqual({ problem });
    expect(await agents.settings!.read()).toEqual(before);
  } finally { await cleanup(folder); }
});

test('the host turns agents on, off and renames them from the board page, and mentions follow at once', async () => {
  const folder = await project();
  const runs: string[] = [];
  const kind = (product: string): AgentKind => ({ product, name: product, models: () => [], adapter: () => ({
    async open({ name }) { return { async run() { runs.push(name); return { status: 'completed', explanation: `${name} answered.` }; } }; },
  }) });
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'settings-test', folder, 'secret', await openAgentSettings(folder, { codex: kind('Codex') }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const board = { ...hostHeaders(server), Origin: url, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' };
  const change = (agents: unknown[]) => fetch(url + '/api/agent-settings', { method: 'PUT', headers: board, body: JSON.stringify({ agents }) });
  let count = 0;
  const mention = async (name: string) => {
    const agent = Object.values(store.read().participants).find(actor => actor.name === name);
    const message = { id: `ask-${++count}`, text: `@${name} hello`, mentions: agent ? [agent.id] : [] };
    const commands = [count === 1 ? { type: 'discuss', discussion: { id: 'thread', objectId: null, message } } : { type: 'reply', discussionId: 'thread', message }];
    await fetch(url + '/api/commands', { method: 'POST', headers: board, body: JSON.stringify({ id: `save-${count}`, commands }) });
    await server.idleAgentTasks();
  };
  try {
    await mention('Codex');
    expect(runs).toEqual([]);

    const enabled = await change([{ id: 'codex', enabled: true, name: 'Ada', model: 'default' }]);
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toMatchObject({ agents: [{ id: 'codex', enabled: true, name: 'Ada' }] });
    await mention('Ada');
    expect(runs).toEqual(['Ada']);

    expect((await change([{ id: 'codex', enabled: false, name: 'Ada', model: 'default' }])).status).toBe(200);
    await mention('Ada');
    expect(runs).toEqual(['Ada']);

    const refused = await change([{ id: 'codex', enabled: true, name: 'A@a', model: 'default' }]);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'Names have up to 40 characters and no @ or line breaks.' });
  } finally {
    server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); await cleanup(folder);
  }
});

/** Models that differ in what they accept: reasoning levels and a fast speed. */
function capable() {
  const runs: Record<string, RunSettings> = {};
  const adapter = (kind: string) => (settings: RunSettings): AgentAdapter => { runs[kind] = settings; return { async open() { throw new Error('unused'); } }; };
  const agents: AgentCatalog = {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', adapter: adapter('claude-code'), models: () => [
      { id: 'default', label: 'Default', efforts: ['low', 'medium', 'high'], fast: true },
      { id: 'opus', label: 'Opus', efforts: ['low', 'medium', 'high', 'max'], fast: true },
      { id: 'haiku', label: 'Haiku' },
    ] },
    codex: { product: 'Codex', name: 'Codex', adapter: adapter('codex'), models: () => [{ id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', efforts: ['low', 'high'] }] },
  };
  return { agents, runs };
}

test('the host picks reasoning and speed for an agent whose model accepts them, and the agent runs with them after a restart', async () => {
  const folder = await project();
  try {
    const { agents: kinds, runs } = capable();
    const agents = await openAgentSettings(folder, kinds);

    const saved = await agents.settings!.update({ agents: [{ id: 'claude-code', enabled: true, name: 'Claude Code', model: 'opus', effort: 'max', speed: 'fast' }] });

    expect(saved).toMatchObject({ agents: [{ id: 'claude-code', model: 'opus', effort: 'max', speed: 'fast', models: [{ id: 'default', efforts: ['low', 'medium', 'high'] }, { id: 'opus', efforts: ['low', 'medium', 'high', 'max'], fast: true }, { id: 'haiku' }] }, { id: 'codex', effort: 'default', speed: 'default' }] });
    expect(must(runs['claude-code'], 'runs[\'claude-code\']')()).toEqual({ model: 'opus', effort: 'max', fast: true });
    expect(must(runs['codex'], 'runs.codex')()).toEqual({});

    const again = capable();
    await openAgentSettings(folder, again.agents);
    expect(must(again.runs['claude-code'], 'again.runs[\'claude-code\']')()).toEqual({ model: 'opus', effort: 'max', fast: true });
  } finally { await cleanup(folder); }
});

test('an option the chosen model does not accept is refused, and moving to a model without it resets it', async () => {
  const folder = await project();
  try {
    const { agents: kinds, runs } = capable();
    const agents = await openAgentSettings(folder, kinds);
    const claude = { id: 'claude-code', enabled: true, name: 'Claude Code' };
    await agents.settings!.update({ agents: [{ ...claude, model: 'opus', effort: 'max', speed: 'fast' }] });

    expect(await agents.settings!.update({ agents: [{ ...claude, model: 'opus', effort: 'ultra', speed: 'fast' }] })).toEqual({ problem: 'Choose one of the Claude Code reasoning levels.' });
    expect(await agents.settings!.update({ agents: [{ id: 'codex', enabled: true, name: 'Codex', model: 'gpt-6.2-astra', effort: 'low', speed: 'fast' }] })).toEqual({ problem: 'Codex does not offer a fast speed.' });
    expect(must(runs['claude-code'], 'runs[\'claude-code\']')()).toEqual({ model: 'opus', effort: 'max', fast: true });

    await agents.settings!.update({ agents: [{ ...claude, model: 'haiku' }] });
    expect(must(runs['claude-code'], 'runs[\'claude-code\']')()).toEqual({ model: 'haiku' });
    expect(await agents.settings!.read()).toMatchObject({ agents: [{ model: 'haiku', effort: 'default', speed: 'default' }, {}] });
  } finally { await cleanup(folder); }
});

test('an agent that cannot work reports why when checked, and an agent already on at startup is checked at once', async () => {
  const folder = await project();
  try {
    const { agents: kinds } = catalog();
    let checks = 0;
    must(kinds['codex'], 'kinds.codex').check = async () => { checks++; return 'The Codex sandbox cannot start.'; };
    const agents = await openAgentSettings(folder, kinds);
    expect(checks).toBe(0);
    expect(await agents.settings!.check('codex')).toEqual({ problem: 'The Codex sandbox cannot start.' });
    expect(await agents.settings!.check('claude-code')).toEqual({});
    expect(await agents.settings!.check('nobody')).toEqual({});

    await agents.settings!.update({ agents: [{ id: 'codex', enabled: true, name: 'Codex', model: 'default' }] });
    checks = 0;
    await openAgentSettings(folder, kinds);
    expect(checks).toBe(1);
  } finally { await cleanup(folder); }
});
