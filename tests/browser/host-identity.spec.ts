// These tests open boards without the shared pre-join fixture: the host's browser must not need it.
import { expect, test, type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';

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

test('the host opens the private link in an existing tab and reloads without a credential in its address', async ({ page }) => {
  const folder = await project('Private host link ');
  const host = await startHost(folder);
  try {
    await page.goto(host.url);
    await expect(page.getByRole('alert')).toHaveText('Open the host link from your terminal.');
    await page.goto(host.browserUrl);
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
    await expect(page).toHaveURL(host.url);
    await page.reload();
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
  } finally { await host.stop(); await cleanup(folder); }
});
