import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, drag, node, saved } from './canvas';

for (const key of ['Delete', 'Backspace']) {
  test(`${key} removes a selected sticker and remains a typing key in editable text`, async ({ page }) => {
    const folder = await project('Delete key '), host = await startHost(folder);
    try {
      await page.goto(host.browserUrl);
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
      await drag(page, { x: 520, y: 280 }, { x: 860, y: 410 });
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
    await page.goto(host.browserUrl);
    await saved(page);
    await page.getByRole('button', { name: 'Section', exact: true }).click();
    await saved(page);
    const section = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    const frame = node(page, section.id);
    await expect(page.getByRole('banner').locator('.island').first()).toHaveCSS('background-color', 'rgb(34, 36, 43)');
    await expect(frame.getByRole('textbox', { name: 'Section title' })).toHaveCSS('color', 'rgb(244, 243, 247)');
    await expect(frame.locator('.canvas-object')).toHaveCSS('background-color', 'rgb(34, 36, 43)');
    await expect(page.getByRole('toolbar', { name: 'Board tools' })).toHaveCSS('background-color', 'rgb(38, 40, 48)');
  } finally { await host.stop(); await cleanup(folder); }
});

test('drawing a text box sets its bounds and the side panel formats it across a restart', async ({ page }) => {
  const folder = await project('Text formatting ');
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    const tool = page.getByRole('button', { name: 'Text', exact: true });
    await tool.click();
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
    const text = page.getByRole('textbox', { name: 'Text text' });
    const formatting = page.getByRole('group', { name: 'Text formatting' });
    await formatting.getByRole('button', { name: 'Blue', exact: true }).click();
    await page.mouse.click(860, 410);
    await expect(text).toHaveCount(0);
    await page.mouse.move(860, 410);
    await page.mouse.down();
    await page.mouse.move(520, 280, { steps: 8 });
    await expect(page.locator('.text-box-preview')).toBeVisible();
    await expect(text).toHaveCount(0);
    await page.mouse.up();
    await expect(text).toBeFocused();
    await expect(text).toHaveCSS('color', 'rgb(78, 112, 235)');
    await text.fill('Formatted writing');
    await text.press('Escape');
    expect((await formatting.boundingBox())!.x).toBeLessThan(32);
    await formatting.getByRole('button', { name: 'Bold italic' }).click();
    await formatting.getByRole('button', { name: 'Large', exact: true }).click();
    await formatting.getByRole('button', { name: 'Center', exact: true }).click();
    await formatting.getByRole('slider', { name: 'Opacity' }).fill('70');
    await saved(page);
    const [object] = (await board(page, host.url)).objects;
    expect(must(object, 'object').geometry).toMatchObject({ x: 520, y: 280, width: 340, height: 130 });

    await host.stop();
    host = await startHost(folder);
    await page.goto(host.browserUrl);
    await saved(page);
    await expect(text).toHaveValue('Formatted writing');
    await expect(text).toHaveCSS('font-weight', '700');
    await expect(text).toHaveCSS('font-style', 'italic');
    await expect(text).toHaveCSS('font-size', '32px');
    await expect(text).toHaveCSS('color', 'rgb(78, 112, 235)');
    await expect(text).toHaveCSS('text-align', 'center');
    await expect(text).toHaveCSS('opacity', '0.7');
    await expect(text).toHaveCSS('padding-top', '18px');
    await expect(text).toHaveCSS('padding-left', '12px');
  } finally { await host.stop(); await cleanup(folder); }
});

test('Delete works after using formatting controls while the object stays selected', async ({ page }) => {
  const folder = await project('Delete formatted object '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await drag(page, { x: 520, y: 280 }, { x: 860, y: 410 });
    const text = page.getByRole('textbox', { name: 'Text text' });
    await text.fill('Delete me');
    await text.press('Escape');
    await page.getByRole('button', { name: 'Large', exact: true }).click();
    await page.keyboard.press('Delete');
    await expect(text).toHaveCount(0);
    await saved(page);
    expect((await board(page, host.url)).objects).toHaveLength(0);
  } finally { await host.stop(); await cleanup(folder); }
});
