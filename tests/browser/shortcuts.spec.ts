import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';

const list = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' });
/** The row for an action, so a key cap is checked against what it does. */
const row = (page: Page, action: RegExp) => list(page).getByRole('listitem').filter({ hasText: action });

/** Every key the README teaches under "Use the board", written down here by hand so the list cannot agree with itself. */
const README = [
  [/^Select/, 'V'], [/^Hand/, 'H'], [/^Pan/, 'Space'], [/^Note/, 'N'], [/^Text/, 'T'], [/^Shape/, 'R'], [/^Section/, 'S'], [/^File/, 'F'],
  [/^Size/, '↑'], [/^Place/, 'Enter'], [/^Copy/, 'Ctrl+C'], [/^Paste/, 'Ctrl+V'], [/^Duplicate/, 'Ctrl+D'],
  [/^Type in/, 'Enter'], [/^Stop typing/, 'Esc'], [/^Snap rotation/, 'Shift'], [/^Open the object menu/, 'Shift+F10'],
  [/^Open the object menu/, 'Menu'], [/^Next cell/, 'Tab'], [/^Save/, 'Ctrl+S'],
] as const;

test('? lists every shortcut the README teaches, grouped by action', async ({ page }) => {
  const folder = await project('Shortcuts list '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.keyboard.press('?');
    await expect(list(page)).toBeVisible();
    for (const group of ['Tools', 'Edit', 'Objects', 'Text box', 'Canvas']) await expect(list(page).getByRole('heading', { name: group, exact: true })).toBeVisible();
    for (const [action, key] of README) await expect(row(page, action).locator('kbd').getByText(key, { exact: true }).first()).toBeVisible();
    await expect(row(page, /^Keyboard shortcuts/).locator('kbd')).toHaveText('?');
  } finally { await host.stop(); await cleanup(folder); }
});

test('? types itself in a field instead of opening the list', async ({ page }) => {
  const folder = await project('Shortcuts typing '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const field = page.locator('.canvas-object textarea, .canvas-object [contenteditable=true]').first();
    await expect(field).toBeFocused();
    await page.keyboard.type('Why?');
    await expect(list(page)).toHaveCount(0);
    expect(await field.evaluate(el => el instanceof HTMLTextAreaElement ? el.value : el.textContent)).toBe('Why?');
  } finally { await host.stop(); await cleanup(folder); }
});

test('the list closes with Escape, its close button or an outside click and puts focus back', async ({ page }) => {
  const folder = await project('Shortcuts close '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const note = page.getByRole('button', { name: 'Note', exact: true });
    const close = [
      () => page.keyboard.press('Escape'),
      () => list(page).getByRole('button', { name: 'Close', exact: true }).click(),
      () => page.mouse.click(8, 500),
    ];
    for (const shut of close) {
      await note.focus();
      await page.keyboard.press('?');
      await expect(list(page)).toBeVisible();
      await expect(list(page).getByRole('button', { name: 'Close', exact: true })).toBeFocused();
      await shut();
      await expect(list(page)).toHaveCount(0);
      await expect(note).toBeFocused();
    }
  } finally { await host.stop(); await cleanup(folder); }
});

test('Keyboard shortcuts in Preferences opens the list and focus returns to Preferences', async ({ page }) => {
  const folder = await project('Shortcuts preferences '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const preferences = page.getByRole('banner').getByRole('button', { name: 'Preferences', exact: true });
    await preferences.click();
    const item = page.getByRole('dialog', { name: 'Preferences' }).getByRole('button', { name: 'Keyboard shortcuts' });
    await expect(item).toHaveAttribute('aria-keyshortcuts', '?');
    await item.click();
    await expect(list(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Preferences' })).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    await expect(preferences).toBeFocused();
  } finally { await host.stop(); await cleanup(folder); }
});

test('the list fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const folder = await project('Shortcuts narrow '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.keyboard.press('?');
    const box = (await list(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  } finally { await host.stop(); await cleanup(folder); }
});
