// These tests open boards without the shared pre-join fixture: the host's browser must not need it.
import { expect, test, type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';
import { launch } from '../../src/server/host';

const avatar = (page: Page) => page.getByRole('banner').getByRole('button', { name: /: edit name and icon$/ });
const participants = (page: Page) => page.evaluate(async () => Object.values((await (await fetch('/api/board')).json()).participants as Record<string, { name: string; icon?: string }>).map(p => p.name));
const identity = async (page: Page, headers: Record<string, string>) => (await (await page.request.get(new URL('/api/me', page.url()).href, { headers })).json()).id as string;

test('the browser that opens the private link is Host with or without a cookie and keeps its name after restart', async ({ browser }) => {
  const folder = await project('Host browser ');
  let host = await startHost(folder);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(host.browserUrl);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await expect(page.getByRole('dialog', { name: 'Join board' })).toHaveCount(0);
    const owner = await identity(page, host.headers);
    expect(await participants(page)).toEqual(['Host']);

    await context.clearCookies();
    await page.reload();
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    expect(await identity(page, host.headers)).toBe(owner);

    await avatar(page).click();
    const field = page.getByRole('textbox', { name: 'Your name' });
    await field.fill('Roberto');
    await page.getByRole('dialog', { name: 'Edit name and icon' }).getByRole('button', { name: 'Next' }).click();
    await page.getByRole('dialog', { name: 'Edit name and icon' }).getByRole('button', { name: 'Save' }).click();
    await expect(avatar(page)).toHaveAccessibleName('Roberto: edit name and icon');
    await saved(page);

    await host.stop();
    host = await startHost(folder);
    await context.clearCookies();
    await page.goto(host.browserUrl);
    await expect(avatar(page)).toHaveAccessibleName('Roberto: edit name and icon');
    expect(await identity(page, host.headers)).toBe(owner);
    expect(await participants(page)).toEqual(['Roberto']);
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});

const linkNeeded = 'Press Enter in the FRAMES terminal, then open the new link.';

test('the host opens a new link in an existing tab and reloads without a code in its address', async ({ page }) => {
  const folder = await project('Private host link ');
  const host = await startHost(folder);
  try {
    await page.goto(host.url);
    await expect(page.getByRole('alert')).toContainText(linkNeeded);
    await page.goto(host.browserUrl);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await expect(page).toHaveURL(host.url);
    await page.reload();
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    const second = await page.context().newPage();
    await second.goto(host.url);
    await expect(avatar(second)).toHaveAccessibleName('Host: edit name and icon');
  } finally { await host.stop(); await cleanup(folder); }
});

// The browser keeps the address it opened with in its history, where an agent's command can read it.
test('a link that was opened once gives another browser nothing, and a new one lets it in', async ({ browser }) => {
  const folder = await project('Used host link ');
  const host = await startHost(folder);
  const first = await browser.newContext(), other = await browser.newContext();
  try {
    const link = host.browserUrl, page = await first.newPage(), stranger = await other.newPage();
    await page.goto(link);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await stranger.goto(link);
    await expect(stranger.getByRole('alert')).toContainText(linkNeeded);
    await stranger.goto(host.browserUrl);
    await expect(avatar(stranger)).toHaveAccessibleName('Host: edit name and icon');
  } finally { await first.close(); await other.close(); await host.stop(); await cleanup(folder); }
});

test('starting FRAMES opens the board as Host, and a tab left open across a restart carries on', async ({ page }) => {
  const folder = await project('Opens as Host ');
  const opened: string[] = [];
  const opener = async (url: string) => { opened.push(url); };
  let host = await launch(folder, { opener, share: false });
  const port = Number(new URL(host.url).port);
  try {
    await page.goto(opened[0]!);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await host.stop();
    host = await launch(folder, { opener, share: false, port });
    const reopened = await page.context().newPage();
    await reopened.goto(opened[1]!);
    await expect(avatar(reopened)).toHaveAccessibleName('Host: edit name and icon');
    // The tab from before the restart picks up the new credential, so what is written there is saved.
    await page.bringToFront();
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    await page.locator('.react-flow__pane').click({ position: { x: 500, y: 400 } });
    await saved(page);
    await expect.poll(async () => (await (await fetch(host.url + 'api/board')).json()).objects.length).toBe(1);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a new link pasted into the tab that is asking for one opens the board there', async ({ page }) => {
  const folder = await project('Stuck tab ');
  let host = await startHost(folder);
  const port = new URL(host.url).port;
  // A second board tab keeps the browser's credential from before the restart, which the restarted host no longer takes.
  const other = await page.context().newPage();
  try {
    await other.goto(host.browserUrl);
    await expect(avatar(other)).toHaveAccessibleName('Host: edit name and icon');
    await host.stop();
    host = await startHost(folder, ['--port', port]);
    await page.goto(host.url);
    await expect(page.getByRole('alert')).toContainText(linkNeeded);
    await page.goto(host.browserUrl);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
  } finally { await host.stop(); await cleanup(folder); }
});
