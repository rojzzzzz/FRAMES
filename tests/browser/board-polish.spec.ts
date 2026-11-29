import { expect, test } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { board, node, saved } from './canvas';

for (const key of ['Delete', 'Backspace']) {
  test(`${key} removes a selected sticker and remains a typing key in editable text`, async ({ page }) => {
    const folder = await project('Delete key '), host = await startHost(folder);
    try {
      await page.goto(host.url);
      await saved(page);
      await page.getByRole('button', { name: 'Stickers' }).click();
      await page.getByRole('menuitem').first().click();
      const sticker = page.locator('.canvas-object.sticker');
      await expect(sticker).toBeVisible();
      await saved(page);
      await page.reload();
      await saved(page);
      await sticker.click();
      await expect(sticker).toHaveClass(/is-selected/);
      await page.keyboard.press(key);
      await expect(sticker).toHaveCount(0);

      await page.getByRole('button', { name: 'Text', exact: true }).click();
      const text = page.getByRole('textbox', { name: 'Text text' });
      await text.fill('ABC');
      await text.press('Home');
      if (key === 'Backspace') await text.press('ArrowRight');
      await text.press(key);
      await expect(text).toHaveValue('BC');
      await text.press('Escape');
      await saved(page);
      expect((await board(page, host.url)).objects.map(o => o.type)).toEqual(['text']);
    } finally { await host.stop(); await cleanup(folder); }
  });
}

test('dark mode keeps the section title, frame and text readable beside the board controls', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const folder = await project('Dark board '), host = await startHost(folder);
  try {
    await page.goto(host.url);
    await saved(page);
    await page.getByRole('button', { name: 'Section', exact: true }).click();
    await saved(page);
    const section = (await board(page, host.url)).objects[0];
    const frame = node(page, section.id);
    await expect(page.locator('.app-header')).toHaveCSS('background-color', 'rgb(33, 43, 49)');
    await expect(frame.getByRole('textbox', { name: 'Section title' })).toHaveCSS('color', 'rgb(231, 238, 242)');
    await expect(frame.locator('.canvas-object')).not.toHaveCSS('background-color', 'rgb(243, 245, 241)');
    await expect(page.getByRole('toolbar', { name: 'Board tools' })).toHaveCSS('background-color', 'rgb(33, 43, 49)');
  } finally { await host.stop(); await cleanup(folder); }
});

test('text style, size and color apply to the selected object and persist after restarting', async ({ page }) => {
  const folder = await project('Text formatting ');
  let host = await startHost(folder);
  try {
    await page.goto(host.url);
    await saved(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const text = page.getByRole('textbox', { name: 'Text text' });
    await text.fill('Formatted writing');
    await text.press('Escape');
    const formatting = page.getByRole('group', { name: 'Text formatting' });
    await formatting.getByRole('combobox', { name: 'Style' }).selectOption('bold-italic');
    await formatting.getByRole('combobox', { name: 'Size' }).selectOption('32');
    await formatting.getByLabel('Color', { exact: true }).fill('#2f5f8f');
    await saved(page);

    await host.stop();
    host = await startHost(folder);
    await page.goto(host.url);
    await saved(page);
    await expect(text).toHaveValue('Formatted writing');
    await expect(text).toHaveCSS('font-weight', '700');
    await expect(text).toHaveCSS('font-style', 'italic');
    await expect(text).toHaveCSS('font-size', '32px');
    await expect(text).toHaveCSS('color', 'rgb(47, 95, 143)');
  } finally { await host.stop(); await cleanup(folder); }
});

test('Delete works after using formatting controls while the object stays selected', async ({ page }) => {
  const folder = await project('Delete formatted object '), host = await startHost(folder);
  try {
    await page.goto(host.url);
    await saved(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const text = page.getByRole('textbox', { name: 'Text text' });
    await text.fill('Delete me');
    await text.press('Escape');
    const size = page.getByRole('combobox', { name: 'Size' });
    await size.focus();
    await size.selectOption('32');
    await page.keyboard.press('Delete');
    await expect(text).toHaveCount(0);
    await saved(page);
    expect((await board(page, host.url)).objects).toHaveLength(0);
  } finally { await host.stop(); await cleanup(folder); }
});
