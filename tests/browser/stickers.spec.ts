import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, moveTo, node, resizeTo, rotateTo, saved } from './canvas';

test('choosing an emoji places a selected sticker on the board', async ({ page }) => {
  const folder = await project('Sticker placement '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    await page.getByRole('button', { name: 'Stickers' }).click();
    const picker = page.getByRole('menu', { name: 'Stickers' });
    await expect(picker).toBeVisible();
    await picker.getByRole('menuitem', { name: 'Party popper' }).click();
    await expect(picker).toHaveCount(0);
    const emoji = page.getByText('🎉', { exact: true });
    await expect(emoji).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rotate object' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await saved(page);
    expect((await board(page, host.url)).objects).toMatchObject([{ type: 'sticker', content: { text: '🎉' } }]);
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});

test('moving, scaling, rotating, copying and deleting stickers survives a host restart', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await project('Sticker restart ');
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    await page.keyboard.press('e');
    const picker = page.getByRole('menu', { name: 'Stickers' });
    await expect(picker.getByRole('menuitem', { name: 'Grinning face' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker.getByRole('menuitem', { name: 'Thumbs up' })).toBeFocused();
    await page.keyboard.press('Enter');
    await saved(page);

    const [original] = (await board(page, host.url)).objects;
    const { id, geometry } = must(original, 'original');
    const sticker = node(page, id);
    const glyph = sticker.getByText('👍', { exact: true });
    const fontSize = () => glyph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    const initialFontSize = await fontSize();
    await moveTo(page, host.url, id, { x: geometry.x + 100, y: geometry.y - 80 });
    await resizeTo(page, host.url, id, 192, 160);
    expect(await fontSize()).toBeGreaterThan(initialFontSize);
    await rotateTo(page, id, 30);
    const [edited] = (await board(page, host.url)).objects;
    expect(must(edited, 'edited').geometry).toMatchObject({ width: 192, height: 160, rotation: 30 });
    expect(must(edited, 'edited').geometry.x).toBeCloseTo(geometry.x + 100, 0);
    expect(must(edited, 'edited').geometry.y).toBeCloseTo(geometry.y - 80, 0);

    await sticker.click();
    await expect(sticker.getByRole('button', { name: 'Rotate object' })).toBeVisible();
    await page.keyboard.press('Control+C');
    await page.keyboard.press('Control+V');
    await saved(page);
    const [kept, copied] = (await board(page, host.url)).objects;
    expect(kept).toEqual(edited);
    expect(copied).toMatchObject({ type: 'sticker', content: { text: '👍' }, geometry: { width: 192, height: 160, rotation: 30 } });
    await menuItem(page, node(page, must(copied, 'copied').id), 'Delete');
    await saved(page);
    expect((await board(page, host.url)).objects).toEqual([edited]);

    await host.stop();
    host = await startHost(folder);
    await page.goto(host.browserUrl);
    await saved(page);
    await expect(glyph).toBeVisible();
    expect(await fontSize()).toBeGreaterThan(initialFontSize);
    expect((await board(page, host.url)).objects).toEqual([edited]);
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});
