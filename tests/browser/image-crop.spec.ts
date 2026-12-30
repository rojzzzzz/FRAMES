import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { expect, test } from './fixtures';
import { must, cleanup, project  } from '../helpers';
import { joinGuest } from './shared-host';
import { board, drag, node, resizeTo, saved } from './canvas';

test('crop handles commit, cancel, undo and restore the original image across browsers', async ({ page, browser }) => {
  const folder = await project('Crop '), publicOrigin = 'https://crop.example.test';
  const server = createBoardServer(await ProjectStore.open(folder), 'crop-test', undefined, 'secret', undefined, { publicOrigin });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = { get browserUrl() { return server.hostLink(`http://127.0.0.1:${(server.address() as { port: number }).port}/`); }, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, stop: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }) };
  const other = await browser.newPage();
  await other.route(publicOrigin + '/**', async route => {
    const response = await route.fetch({ url: route.request().url().replace(publicOrigin + '/', host.url),
      headers: { ...route.request().headers(), host: new URL(publicOrigin).host, origin: publicOrigin } });
    await route.fulfill({ response });
  });
  try {
    await page.goto(host.browserUrl); await saved(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'picture.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="red"/><circle cx="200" cy="150" r="90" fill="blue"/></svg>') });
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await saved(page);
    const initial = await board(page, host.url), id = must(initial.objects[0], 'initial.objects[0]').id;
    await resizeTo(page, host.url, id, 400, 500);
    const rendered = (await node(page, id).locator('.cropped-image').boundingBox())!;
    expect(rendered.width / rendered.height).toBeCloseTo(4 / 3, 1);
    await joinGuest(other, publicOrigin); await saved(other);
    const image = node(page, id);
    await image.dblclick();
    const handle = page.getByRole('button', { name: 'Crop right', exact: true });
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.width).toBeCloseTo(box.height, 0);
    await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x - 80, y: box.y + box.height / 2 });
    await page.keyboard.press('Enter'); await saved(page);
    await expect.poll(async () => must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.crop).toBeTruthy();
    const cropped = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]');
    expect((cropped.content.crop as { width: number }).width).toBeLessThan(0.9);
    await expect(node(other, id).locator('.cropped-image')).toHaveAttribute('data-crop', await image.locator('.cropped-image').getAttribute('data-crop') ?? '');
    await image.dblclick(); await expect(handle).toBeVisible();
    const corner = page.getByRole('button', { name: 'Crop left top', exact: true });
    const again = (await corner.boundingBox())!;
    await drag(page, { x: again.x + again.width / 2, y: again.y + again.height / 2 }, { x: again.x - 40, y: again.y });
    await page.keyboard.press('Escape');
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.crop).toEqual(cropped.content.crop);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').geometry).toEqual(cropped.geometry);
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.crop ?? null).toBeNull();
    await page.getByRole('button', { name: 'Redo', exact: true }).click(); await saved(page);
    await resizeTo(page, host.url, id, 8192, 8192);
    await page.reload(); await saved(page); await image.dblclick();
    const edge = (await handle.boundingBox())!;
    await drag(page, { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 }, { x: edge.x + 400, y: edge.y });
    await page.mouse.click(20, 200); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect((await board(page, host.url)).assets).toEqual(initial.assets);
    await other.reload(); await saved(other);
    await node(other, id).dblclick();
    // Fitted, the image's bottom edge lies under the board tools, so the guest crops from the top.
    const guestHandle = other.getByRole('button', { name: 'Crop top', exact: true });
    const guestEdge = (await guestHandle.boundingBox())!;
    await drag(other, { x: guestEdge.x + guestEdge.width / 2, y: guestEdge.y + guestEdge.height / 2 }, { x: guestEdge.x, y: guestEdge.y + 50 });
    await other.keyboard.press('Enter'); await saved(other);
    await expect.poll(async () => (must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.crop as { height: number }).height).toBeLessThan(1);
    await expect(image.locator('.cropped-image')).toHaveAttribute('data-crop', await node(other, id).locator('.cropped-image').getAttribute('data-crop') ?? '');
  } finally { await other.unrouteAll({ behavior: 'ignoreErrors' }); await other.close(); await host.stop(); await cleanup(folder); }
});
