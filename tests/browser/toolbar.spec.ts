import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, center, drag, saved } from './canvas';

test('Select box-selects and Hand pans without moving the note', async ({ page }) => {
  const folder = await project('Toolbar gestures '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
    const select = toolbar.getByRole('button', { name: 'Select', exact: true });
    const hand = toolbar.getByRole('button', { name: 'Hand', exact: true });
    await expect(select).toHaveAttribute('aria-pressed', 'true');
    await toolbar.getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.press('Escape');
    await saved(page);
    const note = page.locator('.react-flow__node');
    const box = (await note.boundingBox())!;
    const from = { x: box.x - 30, y: box.y - 30 };
    const to = { x: box.x + box.width + 30, y: box.y + box.height + 30 };
    await page.mouse.click(from.x, from.y);
    await expect(note).not.toHaveClass(/\bselected\b/);
    await drag(page, from, to);
    await expect(note).toHaveClass(/\bselected\b/);
    expect(await note.boundingBox()).toEqual(box);

    const before = await board(page, host.url);
    await page.keyboard.press('h');
    await expect(hand).toHaveAttribute('aria-pressed', 'true');
    const body = center(box);
    await drag(page, body, { x: body.x + 90, y: body.y + 60 });
    await expect.poll(async () => (await note.boundingBox())?.x).toBeCloseTo(box.x + 90, 0);
    await saved(page);
    expect(await board(page, host.url)).toEqual(before);

    await page.keyboard.press('v');
    await expect(select).toHaveAttribute('aria-pressed', 'true');
    await hand.click();
    await expect(hand).toHaveAttribute('aria-pressed', 'true');
    await select.click();
    await expect(select).toHaveAttribute('aria-pressed', 'true');
  } finally { await host.stop(); await cleanup(folder); }
});

test('the bottom toolbar exposes the tools in order and shares their actions with the keyboard', async ({ page }) => {
  const folder = await project('Toolbar shortcuts '), host = await startHost(folder);
  try {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(host.browserUrl);
    await saved(page);
    const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
    const tool = (name: string) => toolbar.getByRole('button', { name, exact: true });
    await expect(toolbar.getByRole('button')).toHaveCount(11);
    expect(await toolbar.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))))
      .toEqual(['Select', 'Hand', 'Text', 'Section', 'Note', 'Pen', 'Shape', 'Stickers', 'File', 'Link', 'Discussion']);
    const bar = (await toolbar.boundingBox())!;
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(320);
    expect(720 - bar.y - bar.height).toBeLessThan(24);

    await tool('Select').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tool('Hand')).toBeFocused();

    await page.keyboard.press('p');
    await expect(tool('Pen')).toHaveAttribute('aria-pressed', 'true');
    await tool('Stickers').click();
    await expect(tool('Stickers')).toHaveAttribute('aria-expanded', 'true');
    const stickers = page.getByRole('menu', { name: 'Stickers' });
    const stickerGrid = (await stickers.boundingBox())!;
    expect(stickerGrid.x).toBeGreaterThanOrEqual(0);
    expect(stickerGrid.x + stickerGrid.width).toBeLessThanOrEqual(320);
    expect(stickerGrid.y + stickerGrid.height).toBeLessThan(bar.y);
    await page.keyboard.press('Escape');
    await expect(tool('Stickers')).toBeFocused();
    await tool('Pen').click();
    await page.keyboard.press('e');
    await expect(stickers).toBeVisible();

    await page.keyboard.press('t');
    await expect(stickers).toHaveCount(0);
    await expect(tool('Text')).toHaveAttribute('aria-pressed', 'true');
    const drawing = page.getByRole('group', { name: 'Draw a text box' });
    const formatting = page.getByRole('group', { name: 'Text formatting' });
    const options = (await formatting.boundingBox())!;
    expect(options.x).toBeGreaterThanOrEqual(0);
    expect(options.x + options.width).toBeLessThanOrEqual(320);
    expect(options.y + options.height).toBeLessThan(bar.y);
    expect(options.x + options.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
    await expect(drawing).toBeFocused();
    await expect(drawing).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.text-box-preview')).toBeVisible();
    await page.keyboard.press('Enter');
    const text = page.getByRole('textbox', { name: 'Text text' });
    await expect(text).toBeFocused();
    await expect(formatting).toBeHidden();
    await page.keyboard.type('vhtsnprei');
    await expect(text).toHaveValue('vhtsnprei');
    await page.keyboard.press('Escape');
    await expect(formatting).toBeVisible();
    await page.keyboard.press('s');
    await expect(page.getByRole('textbox', { name: 'Section title' })).toHaveCount(1);
    await page.keyboard.press('n');
    await expect(page.getByRole('textbox', { name: 'Note text' })).toBeFocused();
    await page.keyboard.press('Escape');

    await page.keyboard.press('r');
    const menu = page.getByRole('menu', { name: 'Shapes' });
    await expect(menu.getByRole('menuitem')).toHaveCount(13);
    const grid = (await menu.boundingBox())!;
    expect(grid.x).toBeGreaterThanOrEqual(0);
    expect(grid.x + grid.width).toBeLessThanOrEqual(320);
    expect(grid.y + grid.height).toBeLessThan(bar.y);
    await page.keyboard.press('Escape');
    await expect(tool('Shape')).toBeFocused();
    await tool('Shape').click();
    await page.getByRole('menuitem', { name: 'Circle', exact: true }).click();
    await expect(page.locator('[data-shape="circle"]')).toBeVisible();
    await page.keyboard.press('Escape');

    const openFile = page.waitForEvent('filechooser');
    // The browser starts intercepting file pickers only after that subscription reaches the page, and a key press can overtake it.
    // A round-trip through the page waits for it. Without this the picker opens unseen and the test times out.
    await page.evaluate(() => {});
    await page.keyboard.press('f');
    await (await openFile).setFiles({
      name: 'toolbar.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60"/></svg>'),
    });
    await expect(page.getByRole('img', { name: 'toolbar.svg' })).toBeVisible();
    await saved(page);
  } finally { await host.stop(); await cleanup(folder); }
});

test('zoom stays clickable beside the toolbar and a shortcut cannot interrupt a resize', async ({ page }) => {
  const folder = await project('Toolbar and canvas controls '), host = await startHost(folder);
  try {
    await page.setViewportSize({ width: 820, height: 720 });
    await page.goto(host.browserUrl);
    await saved(page);
    const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
    const edit = page.getByRole('toolbar', { name: 'Edit actions' });
    const fit = page.getByRole('button', { name: 'Fit board' });
    const midDock = (await toolbar.boundingBox())!;
    for (const control of [edit, fit]) {
      const box = (await control.boundingBox())!;
      expect(box.y + box.height).toBeLessThan(midDock.y);
    }
    await page.setViewportSize({ width: 500, height: 720 });
    await toolbar.getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.press('Escape');
    await saved(page);
    const note = page.locator('.react-flow__node');
    const initialWidth = (await note.boundingBox())!.width;
    const fitBox = (await fit.boundingBox())!, toolbarBox = (await toolbar.boundingBox())!;
    expect(fitBox.y + fitBox.height).toBeLessThanOrEqual(toolbarBox.y);
    await fit.click({ trial: true, timeout: 3000 });
    await page.getByRole('button', { name: 'Zoom in', exact: false }).click({ timeout: 3000 });
    await expect.poll(async () => (await note.boundingBox())!.width).toBeGreaterThan(initialWidth);

    const handle = note.getByRole('button', { name: 'Resize right bottom' });
    const from = center((await handle.boundingBox())!);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 16, from.y + 12);
    await page.keyboard.press('h');
    await expect(toolbar.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(from.x + 32, from.y + 24);
    await page.mouse.up();
    await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').geometry.width).toBeGreaterThan(initialWidth);

    await page.keyboard.press('h');
    await expect(toolbar.getByRole('button', { name: 'Hand', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } finally { await host.stop(); await cleanup(folder); }
});

test('the edit bar deletes a selection and can undo and redo it', async ({ page }) => {
  const folder = await project('Toolbar history '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const actions = page.getByRole('toolbar', { name: 'Edit actions' });
    const undo = actions.getByRole('button', { name: 'Undo' });
    const redo = actions.getByRole('button', { name: 'Redo' });
    const remove = actions.getByRole('button', { name: 'Delete' });
    await expect(undo).toBeDisabled(); await expect(redo).toBeDisabled(); await expect(remove).toBeDisabled();
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Note' }).click();
    await page.keyboard.press('Escape'); await saved(page);
    await expect(remove).toBeEnabled(); await remove.click(); await saved(page);
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await undo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await redo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await undo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await undo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await redo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await redo.click(); await saved(page); await expect(page.locator('.react-flow__node')).toHaveCount(0);
  } finally { await host.stop(); await cleanup(folder); }
});

test('zoom and fit remain clickable beside the edit bar on a narrow screen', async ({ page }) => {
  const folder = await project('Narrow controls '), host = await startHost(folder);
  try {
    await page.setViewportSize({ width: 320, height: 720 }); await page.goto(host.browserUrl); await saved(page);
    const actions = page.getByRole('toolbar', { name: 'Edit actions' });
    const fit = page.getByRole('button', { name: 'Fit board' });
    const bar = (await actions.boundingBox())!, control = (await fit.boundingBox())!;
    expect(control.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    await fit.click({ trial: true });
    await page.getByRole('button', { name: 'Zoom in', exact: false }).click({ trial: true });
  } finally { await host.stop(); await cleanup(folder); }
});
