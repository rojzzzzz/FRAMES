import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { basename } from 'node:path';
import { cleanup, project, startHost } from '../helpers';
import { board, menuItem, moveTo, node, resizeTo, saved, zoomOut } from './canvas';

const button = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Preferences', exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Preferences' });
const option = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const toggle = (page: Page, name: string) => panel(page).getByRole('switch', { name, exact: true });
const view = async (page: Page) => (await page.locator('.react-flow__viewport').getAttribute('style'))!;
const scale = async (page: Page) => Number(/scale\(([\d.]+)\)/.exec(await view(page))![1]);

async function open(page: Page) {
  if (await button(page).getAttribute('aria-expanded') !== 'true') await button(page).click();
  await expect(panel(page)).toBeVisible();
}

test('Preferences opens a panel that closes on Escape, on an outside click and on its button', async ({ page }) => {
  const folder = await project('Preferences '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(panel(page)).toBeHidden();

    await button(page).click();
    await expect(panel(page)).toBeVisible();
    await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(button(page)).toBeFocused();

    await button(page).click();
    await expect(panel(page)).toBeVisible();
    await page.getByRole('region', { name: 'Board canvas' }).click({ position: { x: 400, y: 500 } });
    await expect(panel(page)).toBeHidden();

    await button(page).click();
    await button(page).click();
    await expect(panel(page)).toBeHidden();
    await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
  } finally { await host.stop(); await cleanup(folder); }
});

test('grid visibility and snapping apply to gestures and survive reload', async ({ page }) => {
  const folder = await project('Preferences grid '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape'); await saved(page);
    await moveTo(page, host.url, id, { x: 113, y: 137 });
    const geometry = async () => (await board(page, host.url)).objects.find(o => o.id === id)!.geometry;
    expect(await geometry()).toMatchObject({ x: 113, y: 137 });
    await open(page);
    await expect(toggle(page, 'Show grid')).toHaveAttribute('aria-checked', 'true');
    await expect(toggle(page, 'Snap to grid')).toHaveAttribute('aria-checked', 'false');
    await toggle(page, 'Show grid').click(); await toggle(page, 'Snap to grid').click();
    await expect(page.locator('.board-grid')).toHaveCount(0);
    expect(await geometry()).toMatchObject({ x: 113, y: 137 });
    await page.reload(); await saved(page); await open(page);
    await expect(toggle(page, 'Show grid')).toHaveAttribute('aria-checked', 'false');
    await expect(toggle(page, 'Snap to grid')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.board-grid')).toHaveCount(0);
    await page.keyboard.press('Escape'); await zoomOut(page);
    await moveTo(page, host.url, id, { x: 153, y: 174 });
    expect(await geometry()).toMatchObject({ x: 160, y: 180 });
    await resizeTo(page, host.url, id, 273, 207);
    expect(await geometry()).toMatchObject({ x: 160, y: 180, width: 280, height: 200 });
    await open(page); await toggle(page, 'Show grid').click(); await toggle(page, 'Snap to grid').click();
    await page.reload(); await saved(page); await open(page);
    await expect(toggle(page, 'Show grid')).toHaveAttribute('aria-checked', 'true');
    await expect(toggle(page, 'Snap to grid')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.board-grid')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await moveTo(page, host.url, id, { x: 193, y: 217 });
    await resizeTo(page, host.url, id, 273, 207);
    const unsnapped = await geometry();
    expect(unsnapped.x).toBeCloseTo(193, 0); expect(unsnapped.y).toBeCloseTo(217, 0);
    expect(unsnapped).toMatchObject({ width: 273, height: 207 });
  } finally { await host.stop(); await cleanup(folder); }
});

test('hiding comment counts keeps the discussion icon and survives a reload', async ({ page }) => {
  const folder = await project('Preferences counts '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await menuItem(page, node(page, id), 'Discuss');
    const field = page.getByRole('complementary', { name: 'Discussion' }).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('Who owns this?'); await field.press('Enter'); await saved(page);
    const badge = node(page, id).getByRole('button', { name: 'Discussion, 1 message' });
    await expect(badge).toHaveText('1');

    await open(page);
    await expect(toggle(page, 'Comment counts')).toHaveAttribute('aria-checked', 'true');
    await toggle(page, 'Comment counts').click();
    await expect(toggle(page, 'Comment counts')).toHaveAttribute('aria-checked', 'false');
    await expect(badge).toHaveText('');
    await expect(badge).toBeVisible();

    await page.reload(); await saved(page);
    await expect(badge).toHaveText('');
    await open(page);
    await expect(toggle(page, 'Comment counts')).toHaveAttribute('aria-checked', 'false');
    await toggle(page, 'Comment counts').click();
    await expect(badge).toHaveText('1');
  } finally { await host.stop(); await cleanup(folder); }
});

test('the mouse wheel zooms by default, pans when chosen, and keeps the choice after a reload', async ({ page }) => {
  const folder = await project('Preferences wheel '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const canvas = page.getByRole('region', { name: 'Board canvas' });
    await canvas.hover({ position: { x: 600, y: 500 } });
    const zoomed = await scale(page);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => scale(page)).not.toBe(zoomed);

    await open(page);
    await expect(option(page, 'Zoom')).toHaveAttribute('aria-pressed', 'true');
    await option(page, 'Pan').click();
    await expect(option(page, 'Pan')).toHaveAttribute('aria-pressed', 'true');
    await expect(option(page, 'Zoom')).toHaveAttribute('aria-pressed', 'false');

    await page.reload(); await saved(page);
    await canvas.hover({ position: { x: 600, y: 500 } });
    const before = await view(page), steady = await scale(page);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => view(page)).not.toBe(before);
    expect(await scale(page)).toBe(steady);
    await open(page);
    await expect(option(page, 'Pan')).toHaveAttribute('aria-pressed', 'true');
  } finally { await host.stop(); await cleanup(folder); }
});

test('the mention sound can be turned off and stays off after a reload', async ({ page }) => {
  const folder = await project('Preferences sound '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await open(page);
    await expect(toggle(page, 'Mention sound')).toHaveAttribute('aria-checked', 'true');
    await toggle(page, 'Mention sound').click();
    await expect(toggle(page, 'Mention sound')).toHaveAttribute('aria-checked', 'false');
    await page.reload(); await saved(page);
    await open(page);
    await expect(toggle(page, 'Mention sound')).toHaveAttribute('aria-checked', 'false');
  } finally { await host.stop(); await cleanup(folder); }
});


test('theme choices apply immediately and survive reload', async ({ page }) => {
  const folder = await project('Preferences theme '), host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(host.browserUrl); await saved(page); await open(page);
    await expect(option(page, 'Dark')).toBeEnabled();
    await option(page, 'Dark').click();
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await expect(option(page, 'Dark')).toHaveAttribute('aria-pressed', 'true');
    await page.reload(); await saved(page); await open(page);
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await expect(option(page, 'Dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await option(page, 'Light').click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    expect(await page.locator('.board-grid-dots').evaluate(box => getComputedStyle(box).backgroundImage)).toContain('rgb(181, 188, 178)');
    await expect(page.locator('.react-flow__controls')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.react-flow__controls-button').first()).toHaveCSS('color', 'rgb(22, 23, 26)');
    await expect(page.getByRole('banner').locator('.island').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.getByRole('toolbar', { name: 'Board tools' })).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } finally { await host.stop(); await cleanup(folder); }
});


test('System follows OS changes and explicit themes render before the app loads', async ({ page }) => {
  const folder = await project('Preferences startup theme '), host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(host.browserUrl); await saved(page); await open(page);
    await option(page, 'Dark').click();
    await option(page, 'System').click();
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
    await page.reload(); await saved(page); await open(page);
    await expect(option(page, 'System')).toHaveAttribute('aria-pressed', 'true');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    await expect(page.locator('.react-flow')).toHaveCSS('background-color', 'rgb(245, 246, 243)');
    await option(page, 'Dark').click();
    // Hold the app bundle: startup colors must not depend on React mounting.
    await page.route('**/assets/*.js', route => route.abort());
    await page.reload();
    await expect(page.locator('#root')).toBeEmpty();
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 24, 28)');
  } finally { await host.stop(); await cleanup(folder); }
});

test('Export board in Preferences downloads the board as a .frames archive for the host only', async ({ page }) => {
  const folder = await project('Export board '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await open(page);
    const download = page.waitForEvent('download');
    await panel(page).getByRole('button', { name: 'Export board', exact: true }).click();
    expect((await download).suggestedFilename()).toBe(`${basename(folder)}.frames`);
  } finally { await host.stop(); await cleanup(folder); }
});
