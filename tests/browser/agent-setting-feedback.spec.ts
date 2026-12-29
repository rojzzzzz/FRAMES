import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openAgentSettings } from '../../src/server/agent-settings';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { cleanup, project } from '../helpers';

test('the agents menu shows why Fast was not applied in both themes', async ({ page }) => {
  const folder = await project('Setting feedback ');
  const store = await ProjectStore.open(folder);
  const agents = await openAgentSettings(folder, { 'claude-code': {
    product: 'Claude Code', name: 'Claude Code', models: () => [{ id: 'opus', label: 'Opus', fast: true }],
    adapter: () => ({ async open() { return { async run(_payload, { run }) {
      run?.asked({ model: 'opus', fast: true });
      run?.applied({ model: 'claude-opus-5-5', speed: 'off', speedReason: 'sdk_opt_in_required' });
      return { status: 'completed', explanation: 'Done.' };
    } }; } }),
  }, codex: { product: 'Codex', name: 'Codex', models: () => [{ id: 'default', label: 'Default' }], adapter: () => ({ async open() { throw new Error('Disabled fake agent'); } }) } });
  await agents.settings.update({ agents: [{ id: 'claude-code', enabled: true, name: 'Claude Code', model: 'opus', effort: 'default', speed: 'fast' }] });
  const session = await agents.open({ boardId: store.boardId, agentId: 'agent', name: 'Claude Code' });
  await session.run({}, { requestId: 'r', taskId: 't', call: async () => ({ status: 200, body: {} }) });
  const server = createBoardServer(store, 'feedback-test', undefined, 'fake-secret', agents);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  try {
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
    const menu = page.getByRole('dialog', { name: 'Edit name and icon' });
    await menu.getByRole('button', { name: 'Next' }).click();
    const speed = menu.getByRole('combobox', { name: 'Speed' });
    await expect(menu.getByText('Fast was not applied: SDK opt-in required.')).toBeVisible();
    await speed.focus();
    await expect(speed).toBeFocused();
    const screenshots = process.env['FRAMES_SCREENSHOT'];
    if (screenshots) await menu.screenshot({ path: join(screenshots, 'agents-unapplied-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(menu.getByText('Fast was not applied: SDK opt-in required.')).toBeVisible();
    if (screenshots) await menu.screenshot({ path: join(screenshots, 'agents-unapplied-dark.png') });
    await speed.selectOption('default');
    await expect(menu.getByText('Fast was not applied: SDK opt-in required.')).toHaveCount(0);
  } finally {
    const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed;
    await cleanup(folder);
  }
});
