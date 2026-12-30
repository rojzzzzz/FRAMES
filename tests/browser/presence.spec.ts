import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Browser, Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import { cleanup, object, project } from '../helpers';
import { saved } from './canvas';
import { guestContext, joinGuest, startSharedHost } from './shared-host';

const row = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Online now:/ });
const list = (page: Page) => page.getByRole('dialog', { name: 'Online now' });
const icons = (page: Page) => row(page).locator('.presence-who');
async function join(browser: Browser, publicUrl: string, name: string) {
  const context = await guestContext(browser), page = await context.newPage();
  await joinGuest(page, publicUrl, name);
  await saved(page);
  return { context, page };
}
/** The @ list of the board chat, opened with an empty message box. */
async function mentions(page: Page) {
  const box = page.getByRole('combobox', { name: 'Message' });
  if (!await box.isVisible()) await page.getByRole('button', { name: 'Discussion', exact: true }).click();
  await box.fill('');
  await box.pressSequentially('@');
  return page.getByRole('listbox', { name: 'Mention' }).getByRole('option');
}

test('the top bar shows who has the board open, and follows them as they leave and come back', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const folder = await project('Presence ');
  const seeded = await ProjectStore.open(folder);
  await seeded.change({ id: 'seed', commands: [{ type: 'create', object: object('plan') }] });
  await seeded.idle();
  let host = await startSharedHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    // Alone on the board, the bar says nothing.
    await expect(page.locator('.presence')).toBeHidden();

    const ana = await join(browser, host.publicUrl, 'Ana');
    await expect(row(page)).toHaveAccessibleName('Online now: Ana');
    const bruno = await join(browser, host.publicUrl, 'Bruno');
    await expect(row(page)).toHaveAccessibleName('Online now: Bruno, Ana');
    const carla = await join(browser, host.publicUrl, 'Carla');
    await expect(row(page)).toHaveAccessibleName('Online now: Carla, Bruno, Ana');
    await expect(icons(page)).toHaveCount(3);
    await expect(row(page).locator('.presence-more')).toBeHidden();
    const diego = await join(browser, host.publicUrl, 'Diego');
    await expect(row(page)).toHaveAccessibleName('Online now: Diego, Carla, Bruno, Ana');
    await expect(icons(page)).toHaveCount(3);
    await expect(row(page).locator('.presence-more')).toHaveText('+1');
    // Everyone sees the others, never their own icon.
    await expect(row(ana.page)).toHaveAccessibleName('Online now: Diego, Carla, Bruno, Host');

    // A second tab of one person is still one person.
    const second = await ana.context.newPage();
    await second.goto(host.publicUrl); await saved(second);
    await expect(row(second)).toHaveAccessibleName('Online now: Diego, Carla, Bruno, Host');
    await expect(row(page)).toHaveAccessibleName('Online now: Diego, Carla, Bruno, Ana');
    await second.close();

    await icons(page).first().hover();
    await expect(icons(page).first().getByText('Diego', { exact: true })).toHaveCSS('opacity', '1');
    await page.mouse.move(700, 500);

    await row(page).click();
    await expect(list(page).getByRole('listitem')).toHaveText(['Host (you)', 'Diego', 'Carla', 'Bruno', 'Ana']);
    await page.keyboard.press('Escape');
    await expect(list(page)).toBeHidden();
    await expect(row(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(list(page)).toBeVisible();
    await expect(row(page)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(row(page)).toBeFocused();
    // Keyboard focus names everyone the row stands for.
    await expect(row(page).getByText('Diego, Carla, Bruno, Ana', { exact: true })).toHaveCSS('opacity', '1');

    await page.setViewportSize({ width: 360, height: 700 });
    await expect(icons(page)).toHaveCount(1);
    await expect(row(page).locator('.presence-more')).toHaveText('+3');
    // Nothing in the bar is pushed off a narrow window.
    for (const name of ['Share', 'Notifications', 'Preferences', 'Host: edit name and icon']) {
      const box = (await page.getByRole('banner').getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(360);
    }
    await row(page).click();
    await expect(list(page).getByRole('listitem')).toHaveCount(5);
    const panel = (await list(page).boundingBox())!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(360);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 320, height: 700 });
    for (const name of ['Share', 'Notifications', 'Preferences', 'Host: edit name and icon']) {
      const box = (await page.getByRole('banner').getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(320);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });

    // Keys pressed in the list are not about the board behind it.
    const planned = page.locator('.react-flow__node');
    await planned.click();
    await expect(planned).toHaveClass(/selected/);
    await row(page).focus();
    await page.keyboard.press('Enter');
    await expect(list(page)).toBeVisible();
    await page.keyboard.press('Delete');
    await page.keyboard.press('n');
    await page.keyboard.press('Control+d');
    await expect(list(page)).toBeVisible();
    await expect(planned).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    // Closing the page is leaving, once the host has missed its polls.
    await bruno.page.close();
    await expect(row(page)).toHaveAccessibleName('Online now: Diego, Carla, Ana', { timeout: 25_000 });
    const offered = await mentions(page);
    await expect(offered).toHaveText(['Host', 'Ana', 'Carla', 'Diego', 'Bruno']);
    for (const [index, name] of ['Host, online', 'Ana, online', 'Carla, online', 'Diego, online', 'Bruno'].entries()) await expect(offered.nth(index)).toHaveAccessibleName(name);
    await expect(offered.nth(4)).toHaveAttribute('data-presence', 'offline');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox', { name: 'Message' })).toHaveValue('@Ana ');
    await page.getByRole('combobox', { name: 'Message' }).fill('');

    // Coming back is arriving anew, at the front. An open @ list keeps its order, so Enter still means the highlighted person.
    const open = await mentions(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(open.nth(2)).toHaveAccessibleName('Carla, online');
    const brunoAgain = await bruno.context.newPage();
    await brunoAgain.goto(host.publicUrl); await saved(brunoAgain);
    await expect(row(page)).toHaveAccessibleName('Online now: Bruno, Diego, Carla, Ana');
    await expect(open.nth(4)).toHaveAccessibleName('Bruno, online');
    await expect(open.nth(2)).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('combobox', { name: 'Message' }).press('Enter');
    await expect(page.getByRole('combobox', { name: 'Message' })).toHaveValue('@Carla ');
    await page.getByRole('combobox', { name: 'Message' }).fill('');

    // Without the host nobody knows who is here; once it is back, every open board says so again.
    const port = Number(new URL(host.url).port);
    await row(page).click();
    await expect(list(page)).toBeVisible();
    // Share learns that the Host is gone on its own, slower poll: here it has not yet when the row goes.
    await page.route('**/api/host', route => route.fulfill({ json: { publicUrl: host.publicUrl } }));
    await host.stop();
    await expect(page.locator('.board-status')).toHaveText('Disconnected');
    await expect(row(page)).toBeHidden();
    await expect(list(page)).toBeHidden();
    // Focus stays in the top bar, on the next thing that can be pressed.
    await expect(page.getByRole('banner').getByRole('button', { name: 'Notifications', exact: true })).toBeFocused();
    await page.unroute('**/api/host');
    host = await startSharedHost(folder, undefined, port);
    // The new start has a new credential, which the Host's open tab picks up from the link `frames` opens.
    await (await page.context().newPage()).goto(host.browserUrl);
    await expect(row(page)).toHaveAccessibleName(/^Online now: (Ana|Bruno|Carla|Diego)(, (Ana|Bruno|Carla|Diego)){3}$/, { timeout: 25_000 });

    for (const guest of [ana, bruno, carla, diego]) await guest.context.close();
  } finally { await host.stop(); await cleanup(folder); }
});

test('an agent joins the row while it works, ringed, and leaves when its run ends', async ({ page }) => {
  const folder = await project('Presence agent ');
  const store = await ProjectStore.open(folder);
  let end: ((outcome: AgentOutcome) => void) | undefined;
  const fake: AgentAdapter = { async open() { return { async run() { return new Promise<AgentOutcome>(resolve => { end = resolve; }); } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ 'Claude Code': fake }));
  try {
    await store.change({ id: 'seed', commands: [{ type: 'create', object: object('plan') }] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await server.agentsConnected();
    await page.goto(server.hostLink(`http://127.0.0.1:${(server.address() as { port: number }).port}/`));
    await saved(page);
    await expect(page.locator('.presence')).toBeHidden();

    await page.getByRole('button', { name: 'Discussion', exact: true }).click();
    const box = page.getByRole('combobox', { name: 'Message' });
    await box.fill('@Claude Code check the plan');
    await box.press('Enter');

    await expect(row(page)).toHaveAccessibleName('Online now: Claude Code');
    await expect(icons(page)).toHaveAttribute('data-working', 'true');
    await expect(icons(page).getByText('Claude Code · working', { exact: true })).toHaveCount(1);
    await row(page).click();
    await expect(list(page).getByRole('listitem').nth(1)).toHaveText('Claude CodeWorking…');
    await page.keyboard.press('Escape');

    end!({ status: 'completed', explanation: 'Done.' });
    await expect(page.locator('.presence')).toBeHidden();
    await expect(list(page)).toBeHidden();
  } finally {
    end?.({ status: 'completed', explanation: 'Done.' });
    server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder);
  }
});
