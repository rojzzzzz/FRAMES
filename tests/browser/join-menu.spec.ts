// These tests open boards without the shared pre-join fixture, so each new browser meets the join menu.
import { expect, test, type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';

const menu = (page: Page) => page.getByRole('dialog', { name: 'Join board' });

test('a new guest joins through the menu with a free name and a chosen icon, and comes back straight in', async ({ browser }) => {
  const folder = await project('Join menu ');
  const host = await startHost(folder);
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
    await page.goto(host.url);
    await expect(menu(page)).toBeVisible();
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
