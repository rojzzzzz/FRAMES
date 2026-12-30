// These tests open boards without the shared pre-join fixture: the host's browser must not need it.
import { expect, test, type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';

const avatar = (page: Page) => page.getByRole('banner').getByRole('button', { name: /: edit name and icon$/ });
const participants = (page: Page) => page.evaluate(async () => Object.values((await (await fetch('/api/board')).json()).participants as Record<string, { name: string; icon?: string }>).map(p => p.name));
const identity = (page: Page) => page.evaluate(async () => (await (await fetch('/api/me')).json()).id as string);

test('the browser that opens the local address is Host with a cookie, without one and after a restart, and renames itself from its avatar', async ({ browser }) => {
  const folder = await project('Host browser ');
  let host = await startHost(folder);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(host.url);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await expect(page.getByRole('dialog', { name: 'Join board' })).toHaveCount(0);
    const owner = await identity(page);
    expect(await participants(page)).toEqual(['Host']);

    await context.clearCookies();
    await page.reload();
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    expect(await identity(page)).toBe(owner);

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
    await page.goto(host.url);
    await expect(avatar(page)).toHaveAccessibleName('Roberto: edit name and icon');
    expect(await identity(page)).toBe(owner);
    expect(await participants(page)).toEqual(['Roberto']);
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});
