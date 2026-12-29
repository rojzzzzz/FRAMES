import { expect, test } from './fixtures';
import { type Locator } from '@playwright/test';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, moveTo, node, resizeTo, saved, zoomIn } from './canvas';

function screenEndpoints(path: Locator) {
  return path.evaluate(element => {
    const curve = element as SVGPathElement, transform = curve.getScreenCTM()!;
    return [0, curve.getTotalLength()].map(length => {
      const { x, y } = curve.getPointAtLength(length).matrixTransform(transform);
      return [Math.round(x), Math.round(y)];
    });
  });
}

test('one Pen drag previews a vector stroke and saves one board object on release', async ({ page }) => {
  const folder = await project('Pen drawing '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await zoomIn(page, 2);
    await page.mouse.click(250, 280);
    await page.mouse.move(250, 280); await page.mouse.down();
    await page.mouse.move(350, 380, { steps: 8 });
    const curve = page.locator('svg path[stroke-linecap="round"][d*="Q"]');
    await expect(curve).toHaveCount(1);
    const firstCurve = await curve.getAttribute('d');
    await page.mouse.move(470, 250, { steps: 8 });
    await expect(curve).not.toHaveAttribute('d', firstCurve!);
    await expect.poll(() => screenEndpoints(curve)).toEqual([[250, 280], [470, 250]]);
    expect((await board(page, host.url)).objects).toHaveLength(0);
    await page.mouse.up(); await saved(page);

    const { objects } = await board(page, host.url);
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({ type: 'stroke', geometry: { rotation: 0 } });
    const savedCurve = node(page, must(objects[0], 'objects[0]').id).locator('svg path[d*="Q"]');
    await expect(savedCurve).toBeVisible();
    expect(await screenEndpoints(savedCurve)).toEqual([[250, 280], [470, 250]]);
    await expect(page.getByRole('button', { name: 'Pen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } finally { await host.stop(); await cleanup(folder); }
});

test('a Pen stroke can be edited, copied, deleted and reopened after a host restart', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await project('Saved Pen drawing ');
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.keyboard.press('p');
    await page.mouse.move(400, 420); await page.mouse.down();
    await page.mouse.move(500, 320, { steps: 8 });
    await page.mouse.move(600, 420, { steps: 8 });
    await page.mouse.up(); await saved(page);
    const [stroke] = (await board(page, host.url)).objects;
    const item = node(page, must(stroke, 'stroke').id), curve = item.locator('svg path[stroke-linecap="round"]');
    const originalPath = await curve.getAttribute('d');

    await page.keyboard.press('v');
    await item.click(); await expect(item).toHaveClass(/\bselected\b/);
    await moveTo(page, host.url, must(stroke, 'stroke').id, { x: 480, y: 280 });
    await resizeTo(page, host.url, must(stroke, 'stroke').id, 270, 160);
    await expect(curve).not.toHaveAttribute('d', originalPath!);
    const oldWidth = (await item.boundingBox())!.width;
    const resizedPath = await curve.getAttribute('d');
    await zoomIn(page, 2);
    await expect.poll(async () => (await item.boundingBox())!.width).toBeGreaterThan(oldWidth);
    await expect(curve).toHaveAttribute('d', resizedPath!);

    await item.click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'Red', exact: true }).click();
    await expect(curve).toHaveAttribute('stroke', '#a23c2c'); await saved(page);
    await item.click(); await page.keyboard.press('Control+C'); await page.keyboard.press('Control+V'); await saved(page);
    const [edited, copy] = (await board(page, host.url)).objects;
    expect(Math.abs(must(edited, 'edited').geometry.x - 480)).toBeLessThanOrEqual(1);
    expect(Math.abs(must(edited, 'edited').geometry.y - 280)).toBeLessThanOrEqual(1);
    expect(must(edited, 'edited').geometry).toMatchObject({ width: 270, height: 160 });
    expect(copy).toMatchObject({ type: 'stroke', content: must(edited, 'edited').content, style: must(edited, 'edited').style, geometry: { ...must(edited, 'edited').geometry, x: must(edited, 'edited').geometry.x + 24, y: must(edited, 'edited').geometry.y + 24 } });
    expect(must(copy, 'copy').id).not.toBe(must(edited, 'edited').id);

    await host.stop(); host = await startHost(folder);
    await page.goto(host.browserUrl); await saved(page);
    expect((await board(page, host.url)).objects).toEqual([edited, copy]);
    await expect(curve).toHaveAttribute('stroke', '#a23c2c');
    await expect(node(page, must(copy, 'copy').id).locator('svg path[stroke-linecap="round"]')).toHaveAttribute('d', resizedPath!);
    await menuItem(page, node(page, must(copy, 'copy').id), 'Delete'); await saved(page);
    expect((await board(page, host.url)).objects).toEqual([edited]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('Pen appearance applies to new strokes and remains editable after drawing', async ({ page }) => {
  const folder = await project('Pen formatting ');
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.keyboard.press('p');
    const options = page.getByRole('group', { name: 'Pen formatting' });
    const pattern = options.getByRole('combobox', { name: 'Style' });
    const size = options.getByRole('combobox', { name: 'Size' });
    const color = options.getByLabel('Color', { exact: true });
    const dock = page.getByRole('toolbar', { name: 'Board tools' });
    const pill = (await options.boundingBox())!, bar = (await dock.boundingBox())!;
    expect(pill.y + pill.height).toBeLessThan(bar.y);
    expect(pill.x + pill.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
    await dock.getByRole('button', { name: 'Pen' }).focus();
    await page.keyboard.press('Tab');
    await expect(options.getByRole('button', { name: 'Ink' })).toBeFocused();
    await options.getByRole('button', { name: 'Lilac' }).click();
    await expect(options.getByRole('button', { name: 'Lilac' })).toHaveAttribute('aria-pressed', 'true');
    await options.getByRole('button', { name: 'Bold' }).click();
    await expect(size).toHaveValue('6');
    await pattern.selectOption('dashed');
    await size.selectOption('12');
    await color.fill('#2f5f8f');
    await size.focus();

    await page.mouse.move(300, 400); await page.mouse.down();
    await page.mouse.move(480, 350, { steps: 12 });
    const preview = page.locator('.pen-preview path');
    await expect(preview).toHaveAttribute('stroke-width', '12');
    await expect(preview).toHaveAttribute('stroke-dasharray', '36 24');
    await expect(preview).toHaveAttribute('stroke', '#2f5f8f');
    await page.mouse.up(); await saved(page);

    const [stroke] = (await board(page, host.url)).objects;
    await page.keyboard.press('v');
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await node(page, must(stroke, 'stroke').id).click();
    await expect(pattern).toHaveValue('dashed');
    await pattern.selectOption('dotted');
    await size.selectOption('8');
    await color.fill('#a23c2c');
    await saved(page);

    await host.stop(); host = await startHost(folder);
    await page.goto(host.browserUrl); await saved(page);
    const path = node(page, must(stroke, 'stroke').id).locator('.stroke-outline path');
    await expect(path).toHaveAttribute('stroke-width', '8');
    await expect(path).toHaveAttribute('stroke-dasharray', '0 16');
    await expect(path).toHaveAttribute('stroke', '#a23c2c');
  } finally { await host.stop(); await cleanup(folder); }
});
