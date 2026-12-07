// These tests open boards without the shared pre-join fixture, so each new browser meets the join menu.
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../../src/server/host';
import { cleanup, project, startHost } from '../helpers';
import { node, saved } from './canvas';

const menu = (page: Page) => page.getByRole('dialog', { name: 'Join board' });

test('a new guest joins through the menu with a free name and a chosen icon, and comes back straight in', async ({ browser }) => {
  const folder = await project('Join menu ');
  // The board is shared, with `localhost` standing in for its public Share link.
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  // A Share-link guest reaches the host through the Funnel proxy, which adds forwarding headers.
  const first = await browser.newContext(), guest = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } });
  try {
    const ana = await first.newPage();
    await ana.goto(host.url);
    await menu(ana).getByRole('textbox', { name: 'Your name' }).fill('Ana');
    await menu(ana).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(ana)).toBeHidden();
    await saved(ana);
    const anaIcon = await ana.evaluate(async () => { const me = (await (await fetch('/api/me')).json()).id; return (await (await fetch('/api/board')).json()).participants[me].icon as string; });

    const page = await guest.newPage();
    await page.goto(host.publicUrl!);
    await expect(menu(page)).toBeVisible();
    expect(await page.evaluate(async () => (await (await fetch('/api/me')).json()).host)).toBe(false);
    const join = menu(page).getByRole('button', { name: 'Join board' });
    await expect(join).toBeDisabled();
    const name = menu(page).getByRole('textbox', { name: 'Your name' });
    await name.fill('ana');
    await expect(menu(page).getByText('Someone on this board already has that name.')).toBeVisible();
    await expect(join).toBeDisabled();

    await menu(page).getByRole('button', { name: 'Change icon' }).click();
    await expect(menu(page).getByRole('tab', { name: 'Stamps' })).toHaveAttribute('aria-selected', 'true');
    await expect(menu(page).locator(`button[data-icon="${anaIcon}"]`)).toBeDisabled();
    await expect(menu(page).locator(`button[data-icon="${anaIcon}"]`)).toHaveAttribute('title', 'Ana');
    await menu(page).getByRole('tab', { name: 'Faces' }).click();
    await menu(page).getByRole('button', { name: 'Shy', exact: true }).click();
    await expect(menu(page).getByRole('button', { name: 'Shy', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await name.fill('Luis');
    await join.click();
    await expect(menu(page)).toBeHidden();
    await saved(page);
    await expect(page.getByRole('button', { name: 'Luis: edit name and icon' })).toBeVisible();
    const me = await page.evaluate(async () => { const me = (await (await fetch('/api/me')).json()).id; return (await (await fetch('/api/board')).json()).participants[me]; });
    expect(me).toMatchObject({ name: 'Luis', icon: 'faces/shy' });

    await page.reload();
    await expect(page.getByRole('button', { name: 'Luis: edit name and icon' })).toBeVisible();
    await expect(menu(page)).toHaveCount(0);
  } finally { await first.close(); await guest.close(); await host.stop(); await cleanup(folder); }
});

test('a guest who clears cookies on a shared host meets the join menu again and joins as a new person', async ({ browser }) => {
  const folder = await project('Join cleared cookies ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } });
  try {
    const page = await context.newPage();
    const identity = () => page.evaluate(async () => (await (await fetch('/api/me')).json()).id as string);
    await page.goto(host.publicUrl!);
    await menu(page).getByRole('textbox', { name: 'Your name' }).fill('Luis');
    await menu(page).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(page)).toBeHidden();
    await saved(page);
    const before = await identity();

    await context.clearCookies();
    await page.reload();
    await expect(menu(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Luis: edit name and icon' })).toHaveCount(0);
    // The old name still belongs to the old identity, so the same person has to pick another.
    await menu(page).getByRole('textbox', { name: 'Your name' }).fill('luis');
    await expect(menu(page).getByText('Someone on this board already has that name.')).toBeVisible();
    await menu(page).getByRole('textbox', { name: 'Your name' }).fill('Luis B');
    await menu(page).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(page)).toBeHidden();
    await saved(page);
    expect(await identity()).not.toBe(before);
    await expect(page.getByRole('button', { name: 'Luis B: edit name and icon' })).toBeVisible();
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});

test('a newcomer whose icon someone else takes first still joins, with a free one and no error', async ({ browser }) => {
  const folder = await project('Join race ');
  const host = await startHost(folder);
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const ana = await first.newPage(), luis = await second.newPage();
    await ana.goto(host.url);
    await luis.goto(host.url);
    await expect(menu(luis)).toBeVisible();
    // Luis's browser has not heard about Ana when he joins, so both menus offer the same icon.
    const polls = /\/api\/board(\?.*)?$/;
    await luis.route(polls, route => route.fulfill({ status: 204 }));
    for (const [page, name] of [[ana, 'Ana'], [luis, 'Luis']] as const) {
      await menu(page).getByRole('textbox', { name: 'Your name' }).fill(name);
      await menu(page).getByRole('button', { name: 'Join board' }).click();
      await expect(menu(page)).toBeHidden();
      await saved(page);
    }
    await expect(luis.getByRole('alert')).toHaveCount(0);
    const participants = await ana.evaluate(async () => Object.values((await (await fetch('/api/board')).json()).participants as Record<string, { name: string; icon: string }>).map(p => [p.name, p.icon]));
    expect(participants).toEqual([['Host', 'stamps/star'], ['Ana', 'stamps/bolt'], ['Luis', 'stamps/spiral']]);
    await luis.unroute(polls);
    await luis.reload();
    await expect(luis.getByRole('button', { name: 'Luis: edit name and icon' })).toBeVisible();
    await expect(menu(luis)).toHaveCount(0);
  } finally { await first.close(); await second.close(); await host.stop(); await cleanup(folder); }
});

test('a guest image becomes a circular icon other collaborators can see after a restart', async ({ page, browser }) => {
  const folder = await project('Uploaded participant icon ');
  let host = await startHost(folder);
  const other = await browser.newPage();
  try {
    await page.goto(host.url);
    await menu(page).getByRole('textbox', { name: 'Your name' }).fill('Ana');
    await expect(menu(page).getByRole('button', { name: 'Change icon' })).toHaveAttribute('aria-expanded', 'false');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVBcAAAAASUVORK5CYII=', 'base64');
    const chooseImage = () => Promise.all([
      page.waitForEvent('filechooser'),
      menu(page).getByRole('button', { name: 'Upload image' }).click(),
    ]).then(([chooser]) => chooser);
    await (await chooseImage()).setFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(2_000_001) });
    await expect(menu(page).getByRole('alert')).toHaveText('Images can be up to 2 MB.');
    await (await chooseImage()).setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: png });
    await expect(menu(page).getByRole('alert')).toBeHidden();
    await expect(menu(page).getByRole('button', { name: 'Change icon' }).locator('.participant-icon')).toHaveCSS('background-size', /^cover/);
    await menu(page).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(page)).toBeHidden();
    await saved(page);

    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await saved(page);
    const seeIcon = async (joinBoard = false) => {
      await other.goto(host.url);
      if (joinBoard) {
        await menu(other).getByRole('textbox', { name: 'Your name' }).fill('Luis');
        await menu(other).getByRole('button', { name: 'Join board' }).click();
      }
      await node(other, id).click({ button: 'right' });
      const icon = other.locator('.object-attribution .participant-icon');
      await expect(icon).toHaveCSS('border-radius', '50%');
      await expect(icon).toHaveCSS('background-size', /^cover/);
      const image = await icon.evaluate(el => /url\("([^"]+)"\)/.exec(getComputedStyle(el).backgroundImage)?.[1]);
      const response = await other.request.get(image!);
      expect(response.ok()).toBe(true);
      expect(await response.body()).toEqual(png);
    };
    await seeIcon(true);
    await host.stop();
    host = await startHost(folder);
    await seeIcon();
  } finally { await other.close(); await host.stop(); await cleanup(folder); }
});

test('a guest whose browser blocks cookies is asked to enable them, not shown the board as Host', async ({ browser }) => {
  const folder = await project('Cookieless guest ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  const guest = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } });
  try {
    // Drop every cookie the board sets, as a browser that blocks them does.
    await guest.route('**/*', async route => {
      await guest.clearCookies();
      const response = await route.fetch();
      await guest.clearCookies();
      await route.fulfill({ response, headers: Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name !== 'set-cookie')) });
    });
    const page = await guest.newPage();
    await page.goto(host.publicUrl!);
    await expect(page.getByRole('alert')).toHaveText(/Enable cookies/);
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByText('Host', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Note', exact: true })).toHaveCount(0);
  } finally { await guest.close(); await host.stop(); await cleanup(folder); }
});

const sharedHost = (folder: string) => launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
  sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
  return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
} });

test('the join menu stays open with the host reason when another guest takes the name first, and joins after a new name', async ({ browser }) => {
  const folder = await project('Join name race ');
  const host = await sharedHost(folder);
  const early = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } }), late = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.8' } });
  try {
    const ana = await early.newPage(), luis = await late.newPage();
    await ana.goto(host.publicUrl!); await luis.goto(host.publicUrl!);
    await expect(menu(luis)).toBeVisible();
    // Luis's request is held while Ana, who typed the same name, gets in first.
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await luis.route('**/api/commands', async route => { await held; await route.continue(); });
    await menu(luis).getByRole('textbox', { name: 'Your name' }).fill('Sam');
    await menu(luis).getByRole('button', { name: 'Join board' }).click();
    await menu(ana).getByRole('textbox', { name: 'Your name' }).fill('sam');
    await menu(ana).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(ana)).toBeHidden();
    await saved(ana);
    release();
    await expect(menu(luis).getByText('Someone on this board already has that name.')).toBeVisible();
    await expect(menu(luis)).toBeVisible();
    await expect(luis.getByRole('button', { name: /edit name and icon/ })).toHaveCount(0);
    const me = await luis.evaluate(async () => { const me = (await (await fetch('/api/me')).json()).id; return (await (await fetch('/api/board')).json()).participants[me]?.name as string | undefined; });
    expect(me).not.toBe('Sam');
    await menu(luis).getByRole('textbox', { name: 'Your name' }).fill('Luis');
    await menu(luis).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(luis)).toBeHidden();
    await expect(luis.getByRole('button', { name: 'Luis: edit name and icon' })).toBeVisible();
  } finally { await early.close(); await late.close(); await host.stop(); await cleanup(folder); }
});

test('the join menu stays open when the save is rejected, and joining works on retry', async ({ browser }) => {
  const folder = await project('Join rejected ');
  const host = await sharedHost(folder);
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } });
  try {
    const page = await context.newPage();
    await page.goto(host.publicUrl!);
    let reject = true;
    await page.route('**/api/commands', async route => {
      if (reject) await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'The host is not accepting guests.' }) });
      else await route.continue();
    });
    await menu(page).getByRole('textbox', { name: 'Your name' }).fill('Luis');
    await menu(page).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(page).getByText('The host is not accepting guests.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Luis: edit name and icon' })).toHaveCount(0);
    reject = false;
    await menu(page).getByRole('button', { name: 'Join board' }).click();
    await expect(menu(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Luis: edit name and icon' })).toBeVisible();
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});
