import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, node, saved } from './canvas';

for (const colorScheme of ['light', 'dark'] as const) test(`right-clicking sections and shapes shows only their object controls in ${colorScheme}`, async ({ page }) => {
  const folder = await project('Object menus '), host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme });
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: 'Section', exact: true }).click();
    await page.keyboard.press('Escape'); await saved(page);
    const section = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
    await node(page, section).click({ button: 'right', position: { x: 40, y: 60 } });
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Text formatting', exact: true })).toHaveCount(0);
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('group', { name: 'Colour', exact: true })).toBeVisible();
    await menu.getByRole('slider', { name: 'Transparency' }).fill('50');
    await page.keyboard.press('Escape'); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').style.fillTransparency).toBe(50);
    await expect(page.getByRole('group', { name: 'Text formatting', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Shape', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
    await page.keyboard.press('Escape'); await saved(page);
    const shape = (await board(page, host.url)).objects.find(object => object.type === 'shape')!.id;
    await node(page, shape).click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Text formatting', exact: true })).toHaveCount(0);
    await menu.getByRole('menuitemradio', { name: 'Rose', exact: true }).click();
    await page.keyboard.press('Escape'); await saved(page);
    expect((await board(page, host.url)).objects.find(object => object.id === shape)!.style.fill).toBe('#f5dcd6');
  } finally { await host.stop(); await cleanup(folder); }
});

for (const kind of ['Section', 'Shape'] as const) test(`${kind} text formatting stays usable during editing and yields to the object menu`, async ({ page }) => {
  const folder = await project('Edit object text '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: kind, exact: true }).click();
    if (kind === 'Shape') await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
    const text = page.getByRole('textbox', { name: kind === 'Section' ? 'Section title' : 'Shape text', exact: true });
    if (kind === 'Section') await text.dblclick({ force: true });
    await text.fill('Editing text'); await text.press('Escape'); await saved(page);
    const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
    await text.dblclick({ force: true });
    const formatting = page.getByRole('group', { name: 'Text formatting', exact: true });
    await expect(formatting).toBeVisible();
    await formatting.getByRole('combobox', { name: 'Style', exact: true }).focus({ timeout: 5000 });
    await expect(formatting).toBeVisible();
    await formatting.getByRole('combobox', { name: 'Style', exact: true }).selectOption('bold');
    await formatting.getByRole('combobox', { name: 'Size', exact: true }).selectOption('24');
    await text.click(); await text.fill('Formatted text');
    await node(page, id).click({ button: 'right', position: { x: 40, y: 60 } });
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(formatting).toHaveCount(0);
    await page.keyboard.press('Escape'); await saved(page);
    expect((await board(page, host.url)).objects[0]).toMatchObject({ content: { text: 'Formatted text' }, style: { textStyle: 'bold', textSize: 24 } });
    await node(page, id).focus(); await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(formatting).toHaveCount(0);
    await page.keyboard.press('Escape');
  } finally { await host.stop(); await cleanup(folder); }
});
