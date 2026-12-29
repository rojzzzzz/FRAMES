import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openAgentSettings } from '../../src/server/agent-settings';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { hostHeaders, cleanup, project } from '../helpers';

const found = [
  { id: 'https://docs.example/mcp', name: 'Google Docs', available: true },
  { id: 'https://drive.example/mcp', name: 'Google Drive', available: true },
  { id: 'https://monid.example/mcp', name: 'Monid MCP', available: false },
];
const settings = async (page: Page, headers: Record<string, string>) => (await (await page.request.get(new URL('/api/agent-settings', page.url()).href, { headers })).json()).agents as { id: string; connectors: unknown; guestConnectors: unknown; guestWeb: boolean }[];

test('the host sets both connector switches with the keyboard, in both themes, and they are saved', async ({ page }) => {
  const folder = await project('Connector settings ');
  const store = await ProjectStore.open(folder);
  const adapter = () => ({ async open() { throw new Error('Disabled fake agent'); } });
  const agents = await openAgentSettings(folder, {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [], adapter, connectors: async () => found },
    codex: { product: 'Codex', name: 'Codex', models: () => [], adapter },
  });
  await agents.settings.update({ agents: [{ id: 'claude-code', enabled: true, name: 'Claude Code', model: 'default' }] });
  const server = createBoardServer(store, 'connectors-browser', undefined, 'fake-secret', agents);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  const screenshots = process.env['FRAMES_SCREENSHOT'];
  try {
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
    const menu = page.getByRole('dialog', { name: 'Edit name and icon' });
    await menu.getByRole('button', { name: 'Next' }).click();
    const tile = menu.getByRole('group', { name: 'Claude Code' });
    const connectors = tile.getByRole('group', { name: 'Connectors' }), guests = tile.getByRole('group', { name: 'Guests' });

    // Off is the default for both, and guests wait for the general switch.
    await expect(connectors.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    await expect(guests.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    await expect(guests.getByRole('button', { name: 'All' })).toBeDisabled();
    await expect(tile.getByRole('group', { name: 'Choose connectors' })).toHaveCount(0);

    await connectors.getByRole('button', { name: 'Choose' }).click();
    const list = tile.getByRole('group', { name: 'Choose connectors' });
    await expect(list.getByRole('checkbox')).toHaveCount(3);
    await expect(list.getByRole('checkbox', { name: 'Monid MCP Unavailable' })).toBeDisabled();
    await expect(list.getByText('Unavailable')).toBeVisible();

    // Keyboard: Space ticks the focused box.
    await list.getByRole('checkbox', { name: 'Google Docs' }).focus();
    await page.keyboard.press('Space');
    await expect(list.getByRole('checkbox', { name: 'Google Docs' })).toBeChecked();
    await list.getByRole('checkbox', { name: 'Google Drive' }).focus();
    await page.keyboard.press('Space');

    await guests.getByRole('button', { name: 'Choose' }).focus();
    await page.keyboard.press('Enter');
    const guestList = tile.getByRole('group', { name: 'Choose guest connectors' });
    // Guests are offered only what the general switch allows.
    await expect(guestList.getByRole('checkbox')).toHaveCount(2);
    await guestList.getByRole('checkbox', { name: 'Google Docs' }).check();
    await guestList.getByRole('checkbox', { name: 'Google Drive' }).check();
    if (screenshots) await tile.screenshot({ path: join(screenshots, 'connectors-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(guestList).toBeVisible();
    if (screenshots) await tile.screenshot({ path: join(screenshots, 'connectors-dark.png') });

    // Narrowing the general switch takes the guest choice with it.
    await list.getByRole('checkbox', { name: 'Google Drive' }).uncheck();
    await expect(guestList.getByRole('checkbox')).toHaveCount(1);
    await expect(guestList.getByRole('checkbox', { name: 'Google Docs' })).toBeChecked();

    await menu.getByRole('button', { name: 'Save' }).click();
    await expect(menu).toBeHidden();
    expect(await settings(page, hostHeaders(server))).toMatchObject([
      { id: 'claude-code', connectors: { mode: 'choose', ids: [found[0]!.id] }, guestConnectors: { mode: 'choose', ids: [found[0]!.id] } },
      { id: 'codex', connectors: { mode: 'off' }, guestConnectors: { mode: 'off' } },
    ]);
    expect(await agents.settings.connectorsFor('claude-code', 'guest')).toEqual([found[0]]);
  } finally {
    server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder);
  }
});

test('the host turns web for guests on beside Guests with the keyboard; it starts off, is saved and rests with its agent', async ({ page }) => {
  const folder = await project('Guest web switch ');
  const store = await ProjectStore.open(folder);
  const adapter = () => ({ async open() { throw new Error('Disabled fake agent'); } });
  const agents = await openAgentSettings(folder, {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [], adapter },
    codex: { product: 'Codex', name: 'Codex', models: () => [], adapter },
  });
  await agents.settings.update({ agents: [{ id: 'claude-code', enabled: true, name: 'Claude Code', model: 'default' }] });
  const server = createBoardServer(store, 'guest-web-browser', undefined, 'fake-secret', agents);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  const screenshots = process.env['FRAMES_SCREENSHOT'];
  try {
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
    const menu = page.getByRole('dialog', { name: 'Edit name and icon' });
    await menu.getByRole('button', { name: 'Next' }).click();
    const tile = menu.getByRole('group', { name: 'Claude Code' });
    const web = tile.getByRole('switch', { name: 'Web for guests' });
    await expect(tile.getByText('Web for guests', { exact: true })).toBeVisible();
    await expect(web).toHaveAttribute('aria-checked', 'false');
    await expect(menu.getByRole('group', { name: 'Codex' }).getByRole('switch', { name: 'Web for guests' })).toHaveCount(0);

    await web.focus();
    await page.keyboard.press('Space');
    await expect(web).toHaveAttribute('aria-checked', 'true');
    if (screenshots) await tile.screenshot({ path: join(screenshots, 'guest-web-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    if (screenshots) await tile.screenshot({ path: join(screenshots, 'guest-web-dark.png') });

    await menu.getByRole('button', { name: 'Save' }).click();
    await expect(menu).toBeHidden();
    expect(await settings(page, hostHeaders(server))).toMatchObject([{ id: 'claude-code', guestWeb: true }, { id: 'codex', guestWeb: false }]);
  } finally {
    server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder);
  }
});
