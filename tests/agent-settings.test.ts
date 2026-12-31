import { expect, test } from 'vitest';
import { once } from 'node:events';
import { openAgentSettings, type AgentCatalog, type AgentKind, type RunSettings } from '../src/server/agent-settings';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { AgentSessions, type AgentAdapter } from '../src/server/agent-sessions';
import { runtimeSession } from '../src/server/agent-runtime-session';
import { must, cleanup, project  } from './helpers';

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
    expect(await session.run({}, { requestId: 'r', taskId: 't', call: async () => ({ status: 200, body: {} }) })).toEqual({ status: 'completed', explanation: 'codex' });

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

test('guest mentions tell each enabled agent its current peers and who can generate images', async () => {
  const folder = await project();
  try {
    const kind = (product: string, imageGeneration: boolean): AgentKind => ({
      product, name: product, models: () => [],
      adapter: () => ({
        imageGeneration,
        async open({ name }) {
          return runtimeSession({
            label: product, name, project: folder, imageGeneration, mentionRules: 'system',
            mcpCommand: { command: 'node', args: ['frames.mjs', 'mcp'] },
            fixture: { name: 'smoke.md', content: '', writePrompt: '' },
            async turn(prompt) { return { reply: prompt, denied: false }; },
          });
        },
      }),
    });
    const agents = await openAgentSettings(folder, { 'claude-code': kind('Claude Code', false), codex: kind('Codex', true) });
    const claude = { id: 'claude-code', enabled: true, name: 'Claude', model: 'default' };
    const codex = { id: 'codex', enabled: true, name: 'Chatgpt', model: 'default' };
    await agents.settings.update({ agents: [claude, codex] });
    const open = (name: string) => agents.open({ boardId: 'board', agentId: name, name });
    const prompt = async (session: Awaited<ReturnType<typeof open>>, name: string, handoffs = 0) => {
      const payload = { request: { agent: name, taskId: 'ask', text: 'Illustrate a lighthouse', from: 'Guest', handoffs }, board: { title: 'Launch', revision: 1 }, origin: null };
      const outcome = await session.run(payload, { requester: 'guest', requestId: 'save', taskId: 'ask', call: async () => ({ status: 200, body: {} }) });
      expect(outcome.status).toBe('completed');
      return outcome.explanation;
    };

    const claudeSession = await open('Claude');
    const claudePrompt = await prompt(claudeSession, 'Claude');
    expect(claudePrompt).toContain('Other agents on this board: @Chatgpt (can generate images).');
    expect(claudePrompt).toContain('For a photo or an illustration, hand off by mentioning @Chatgpt in your reply.');
    expect(claudePrompt).not.toContain('@Codex');
    const capped = await prompt(claudeSession, 'Claude', 2);
    expect(capped).toContain('The handoff limit has been reached. For a photo or an illustration, tell the person to ask @Chatgpt.');
    expect(capped).not.toContain('hand off by mentioning');
    const codexPrompt = await prompt(await open('Chatgpt'), 'Chatgpt');
    expect(codexPrompt).toContain('Other agents on this board: @Claude.');
    expect(codexPrompt).toContain('You can generate images; attach them by file path, never as text.');

    await agents.settings.update({ agents: [{ ...codex, name: 'Image Maker' }] });
    const renamed = await prompt(claudeSession, 'Claude');
    expect(renamed).toContain('For a photo or an illustration, hand off by mentioning @Image Maker in your reply.');
    expect(renamed).not.toContain('@Chatgpt');

    await agents.settings.update({ agents: [{ ...codex, name: 'Image Maker', enabled: false }, { ...claude, name: 'Codex' }] });
    const alone = await prompt(await open('Codex'), 'Codex');
    expect(alone).toContain('No enabled agent can generate photos or illustrations.');
    expect(alone).not.toContain('@Image Maker');
    expect(alone).not.toContain('You can generate images');
  } finally { await cleanup(folder); }
});

test('the handoff names the agent as it appears on the board when a person has the same name', async () => {
  const folder = await project();
  try {
    const { agents: kinds } = catalog();
    let prompt = '';
    const claude = must(kinds['claude-code'], 'kinds.claude-code');
    claude.adapter = () => ({
      async open({ name }) {
        return runtimeSession({
          label: 'Claude Code', name, project: folder, mcpCommand: { command: 'node', args: ['frames.mjs', 'mcp'] },
          fixture: { name: 'smoke.md', content: '', writePrompt: '' },
          async turn(text) { prompt = text; return { reply: '@Chatgpt (agent), illustrate a lighthouse.', denied: false }; },
        });
      },
    });
    const codex = must(kinds['codex'], 'kinds.codex');
    const openCodex = codex.adapter;
    codex.adapter = settings => ({ ...openCodex(settings), imageGeneration: true });
    const adapter = await openAgentSettings(folder, kinds);
    await adapter.settings.update({ agents: [
      { id: 'claude-code', enabled: true, name: 'Claude', model: 'default' },
      { id: 'codex', enabled: true, name: 'Chatgpt', model: 'default' },
    ] });
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'rename-host', commands: [{ type: 'rename', participantId: store.ownerId, name: 'Chatgpt' }] });
    const sessions = new AgentSessions(store, adapter);
    await sessions.connect();
    const addressed = must(Object.values(store.participants).find(actor => actor.name === 'Claude'), 'Claude on the board');
    const saved = await store.change({ id: 'save', commands: [
      { type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Claude illustrate a lighthouse', mentions: [addressed.id] } } },
    ] }, store.ownerId);
    await sessions.dispatchMentions(saved.createdMessages);
    await sessions.idle();
    expect(prompt).toContain('For a photo or an illustration, hand off by mentioning @Chatgpt (agent) in your reply.');
    expect(sessions.progress(null)).toEqual(expect.arrayContaining([expect.objectContaining({ agentName: 'Chatgpt (agent)', status: 'completed' })]));
  } finally { await cleanup(folder); }
});

test('an open session follows the latest spelling and product for the name it serves', async () => {
  const folder = await project();
  try {
    const kind = (product: string): AgentKind => ({
      name: product, product, models: () => [],
      adapter: () => ({ async open({ name }) {
        return { async run() { return { status: 'completed', explanation: `${name} ran on ${product}.` }; } };
      } }),
    });
    const agents = await openAgentSettings(folder, { 'claude-code': kind('Claude Code'), codex: kind('Codex') });
    const codex = { id: 'codex', enabled: true, name: 'Chatgpt', model: 'default' };
    await agents.settings.update({ agents: [codex] });
    const session = await agents.open({ boardId: 'board', agentId: 'agent', name: 'Chatgpt' });
    const run = () => session.run({}, { requestId: 'ask', taskId: 'ask', call: async () => ({ status: 200, body: {} }) });
    expect((await run()).explanation).toBe('Chatgpt ran on Codex.');

    await agents.settings.update({ agents: [{ ...codex, name: 'ChatGPT' }] });
    expect((await run()).explanation).toBe('ChatGPT ran on Codex.');

    await agents.settings.update({ agents: [{ ...codex, name: 'Image Maker' }, { ...codex, id: 'claude-code' }] });
    expect((await run()).explanation).toBe('Chatgpt ran on Claude Code.');
  } finally { await cleanup(folder); }
});

test.each([
  [{ agents: [{ id: 'codex', enabled: true, name: 'Claude Code', model: 'default' }] }, 'Give each agent a different name.'],
  [{ agents: [{ id: 'codex', enabled: true, name: '@Codex', model: 'default' }] }, 'Names have up to 40 characters and no @ or line breaks.'],
  [{ agents: [{ id: 'codex', enabled: true, name: 'Chatgpt', model: 'gpt-0' }] }, 'Choose a model for Chatgpt.'],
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
  const board = { Origin: url, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' };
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

    expect(await agents.settings!.update({ agents: [{ ...claude, name: 'Claude', model: 'opus', effort: 'ultra', speed: 'fast' }] })).toEqual({ problem: 'Choose a reasoning level for Claude.' });
    expect(await agents.settings!.update({ agents: [
      { id: 'codex', enabled: true, name: 'Chatgpt', model: 'gpt-6.2-astra', effort: 'low', speed: 'fast' },
    ] })).toEqual({ problem: 'Chatgpt does not offer a fast speed.' });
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
