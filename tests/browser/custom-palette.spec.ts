import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, node, saved } from './canvas';

for (const colorScheme of ['light', 'dark'] as const) test(`the object palette accepts any color alongside transparency and remembers it in ${colorScheme}`, async ({ page, browser }) => {
  const folder = await project('Custom palette ');
  let host = await startHost(folder);
  const other = await browser.newPage();
  try {
    await page.emulateMedia({ colorScheme });
    await page.goto(host.browserUrl); await saved(page);
    await other.goto(host.browserUrl); await saved(other);
    await page.getByRole('button', { name: 'Section', exact: true }).click(); await saved(page);
    const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
    await node(page, id).click({ button: 'right', position: { x: 40, y: 60 } });
    const menu = page.getByRole('menu');
    const custom = menu.getByLabel('Custom color', { exact: true });
    await expect(custom).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds?.height).toBeLessThan(275);
    expect(bounds?.width).toBeLessThanOrEqual(264);
    const last = await menu.getByRole('menuitemradio').last().boundingBox();
    expect(Math.abs((await custom.boundingBox())!.y - last!.y)).toBeLessThan(5);
    await custom.fill('#197ac9');
    await expect(menu).toBeVisible();
    await menu.getByRole('slider', { name: 'Transparency', exact: true }).fill('35');
    await page.screenshot({ path: test.info().outputPath('palette.png') });
    await page.keyboard.press('Escape'); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').style).toMatchObject({ fill: '#197ac9', fillTransparency: 35 });
    await expect.poll(async () => (await board(other, host.url)).objects[0]?.style.fill).toBe('#197ac9');
    await host.stop(); host = await startHost(folder);
    await page.goto(host.browserUrl); await saved(page);
    await node(page, id).click({ button: 'right', position: { x: 40, y: 60 } });
    await expect(custom).toHaveValue('#197ac9');
    await menu.getByRole('menuitemradio', { name: 'Rose', exact: true }).click();
    await expect(menu).toBeVisible();
    await expect(custom).toHaveValue('#f5dcd6');
    await expect(custom.locator('..')).toHaveCSS('box-shadow', 'none');
    await page.keyboard.press('Escape'); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').style).toMatchObject({ fill: '#f5dcd6', fillTransparency: 35 });
  } finally { await other.close(); await host.stop(); await cleanup(folder); }
});

test('keyboard navigation moves into and past the custom color picker', async ({ page }) => {
  const folder = await project('Palette keyboard '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: 'Section', exact: true }).click(); await saved(page);
    const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
    await node(page, id).focus(); await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu'), custom = menu.getByLabel('Custom color', { exact: true });
    await custom.focus(); await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitemradio').last()).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(custom).toBeFocused();
    const slider = menu.getByRole('slider', { name: 'Transparency' });
    await page.keyboard.press('ArrowDown'); await expect(slider).toBeFocused();
    await page.keyboard.press('ArrowRight'); await expect(slider).toHaveValue('1');
    await page.keyboard.press('ArrowDown'); await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowUp'); await expect(slider).toBeFocused();
    await page.keyboard.press('ArrowUp'); await expect(custom).toBeFocused();
    await page.keyboard.press('Home'); await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeFocused();
    await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0);
  } finally { await host.stop(); await cleanup(folder); }
});
