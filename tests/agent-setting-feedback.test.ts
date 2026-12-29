import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { openAgentSettings } from '../src/server/agent-settings';
import { AgentTiles, type AgentSetting } from '../src/client/agent-settings';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

vi.hoisted(() => { globalThis.HTMLElement = class {} as unknown as typeof HTMLElement; });

test('an unapplied Fast choice is reported in the result and beside Speed in the menu, then clears for a new choice', async () => {
  const folder = await project();
  try {
    const agents = await openAgentSettings(folder, { claude: {
      product: 'Claude Code', name: 'Claude Code', models: () => [{ id: 'opus', label: 'Opus', fast: true }],
      adapter: settings => ({ async open() { return { async run(_payload, { run }) {
        const { model, effort, fast } = settings();
        run?.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
        run?.applied({ model: 'claude-opus-5-5', speed: 'off', speedReason: 'sdk_opt_in_required' });
        return { status: 'completed', explanation: 'Done.' };
      } }; } }),
    } });
    const choice = { id: 'claude', enabled: true, name: 'Claude Code', model: 'opus', effort: 'default', speed: 'fast' };
    await agents.settings.update({ agents: [choice] });
    const session = await agents.open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' });
    expect(await session.run({}, { requestId: 'r', taskId: 't', call: async () => ({ status: 200, body: {} }) })).toEqual({
      status: 'completed', explanation: 'Done.\n\nFast was not applied: SDK opt-in required.',
    });
    const view = await agents.settings.read();
    expect(view.agents[0]).toMatchObject({ settingProblems: { speed: 'Fast was not applied: SDK opt-in required.' } });
    const store = await ProjectStore.open(folder);
    const markup = renderToStaticMarkup(createElement(AgentTiles, { board: store.read(), agents: view.agents as AgentSetting[], busy: false, onChange() {} }));
    expect(markup).toContain('Speed');
    expect(markup).toContain('Fast was not applied: SDK opt-in required.');
    await agents.settings.update({ agents: [{ ...choice, speed: 'default' }] });
    expect((await agents.settings.read()).agents[0]).not.toHaveProperty('settingProblems');
  } finally { await cleanup(folder); }
});

test.each([
  [{ model: 'gpt-test', effort: 'high', speed: 'priority' }, 'Done.'],
  [{ model: 'gpt-other', effort: 'low', speed: 'off' }, 'Done.\n\nFast was not applied: agent reported off.\nReasoning was not applied: agent reported low.\nModel was not applied: agent reported gpt-other.'],
  [{}, 'Done.\n\nFast: not reported.\nReasoning: not reported.\nModel: not reported.'],
])('reports only unapplied or unreported settings: %j', async (applied, expected) => {
  const folder = await project();
  try {
    const agents = await openAgentSettings(folder, { codex: {
      product: 'Codex', name: 'Codex', models: () => [{ id: 'gpt-test', label: 'Test', fast: true, efforts: ['high'] }],
      adapter: () => ({ async open() { return { async run(_payload, { run }) {
        run?.asked({ model: 'gpt-test', effort: 'high', fast: true });
        run?.applied(applied);
        return { status: 'completed', explanation: 'Done.' };
      } }; } }),
    } });
    await agents.settings.update({ agents: [{ id: 'codex', name: 'Codex', enabled: true, model: 'gpt-test', effort: 'high', speed: 'fast' }] });
    const session = await agents.open({ boardId: 'board', agentId: 'agent', name: 'Codex' });
    expect(await session.run({}, { requester: 'host', requestId: 'r', taskId: 't', call: async () => ({ status: 200, body: {} }) })).toEqual({ status: 'completed', explanation: expected });
  } finally { await cleanup(folder); }
});
