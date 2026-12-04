import { expect, test } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { board, drag, node, saved } from './canvas';

test('crop handles commit, cancel, undo and restore the original image across browsers', async ({ page, browser }) => {
  const folder = await project('Crop '), host = await startHost(folder);
  const other = await browser.newPage();
  try {
    await page.goto(host.url); await saved(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'picture.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="red"/><circle cx="200" cy="150" r="90" fill="blue"/></svg>') });
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await saved(page);
    const initial = await board(page, host.url), id = initial.objects[0].id;
    await other.goto(host.url); await saved(other);
    const image = node(page, id);
    await image.dblclick();
    const handle = page.getByRole('button', { name: 'Crop right', exact: true });
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x - 80, y: box.y + box.height / 2 });
    await page.keyboard.press('Enter'); await saved(page);
    await expect.poll(async () => (await board(page, host.url)).objects[0].content.crop).toBeTruthy();
    const cropped = (await board(page, host.url)).objects[0];
    expect((cropped.content.crop as { width: number }).width).toBeLessThan(0.9);
    await expect(node(other, id).locator('.cropped-image')).toHaveAttribute('viewBox', await image.locator('.cropped-image').getAttribute('viewBox') ?? '');
    await image.dblclick(); await expect(handle).toBeVisible();
    const again = (await handle.boundingBox())!;
    await drag(page, { x: again.x + again.width / 2, y: again.y + again.height / 2 }, { x: again.x - 40, y: again.y });
    await page.keyboard.press('Escape');
    expect((await board(page, host.url)).objects[0].content.crop).toEqual(cropped.content.crop);
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await saved(page);
    expect((await board(page, host.url)).objects[0].content.crop ?? null).toBeNull();
    await page.getByRole('button', { name: 'Redo', exact: true }).click(); await saved(page);
    await page.reload(); await saved(page); await image.dblclick();
    const edge = (await handle.boundingBox())!;
    await drag(page, { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 }, { x: edge.x + 400, y: edge.y });
    await page.mouse.click(20, 200); await saved(page);
    expect((await board(page, host.url)).objects[0].content.crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect((await board(page, host.url)).assets).toEqual(initial.assets);
  } finally { await other.close(); await host.stop(); await cleanup(folder); }
});

