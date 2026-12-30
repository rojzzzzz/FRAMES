import { expect, type Page } from '@playwright/test';
import { cleanup, project } from '../helpers';
import { node, saved } from './canvas';
import { startSharedHost } from './shared-host';

// Shared by the live-embed click specs. Headed Chrome and Edge hand a mouse press to a page from another site only when nothing clips, transforms or paints over that page's frame
// (docs/validation/lk-18.md). Headless browsers do not, so the click test needs a window; the structure test runs everywhere.
const crossSite = '<body style="margin:0"><button style="position:absolute;inset:0;width:100%;height:100%;font-size:32px">Play</button>' +
  '<script>for (const type of ["mousedown", "mouseup", "click"]) addEventListener(type, () => parent.postMessage({ clicked: type }, "*"), true)</script>';
const live = { type: 'create', object: { type: 'link', geometry: { y: 100, width: 332, height: 254, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } };
export const link = (id: string, url: string, x: number) => ({ ...live, object: { ...live.object, id, geometry: { ...live.object.geometry, x }, content: { url, text: id, preview: { status: 'unavailable', site: new URL(url).hostname } } } });

/** A board with a Vimeo card and a YouTube card whose providers answer with a page of ours, from another site than the board's. */
export async function boardWithProviders(page: Page, commands: unknown[] = [link('film', 'https://vimeo.com/76979871', 100), link('tube', 'https://youtu.be/Z2d9kRYwPqQ', 600)]) {
  const folder = await project('Live embed clicks '), host = await startSharedHost(folder, { lookup: async () => [], isBlocked: () => true });
  await page.context().route(url => ['www.youtube.com', 'player.vimeo.com'].includes(url.hostname),
    route => route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: crossSite }));
  await page.addInitScript(() => {
    (window as unknown as { heard: string[] }).heard = [];
    addEventListener('message', event => { if (event.data?.clicked) (window as unknown as { heard: string[] }).heard.push(event.data.clicked); });
  });
  await page.goto(host.browserUrl); await saved(page);
  const added = await page.request.post(`${host.url}api/commands`, { headers: host.headers, data: { id: 'seed-clicks', commands } });
  expect(added.ok()).toBe(true);
  await page.reload(); await saved(page);
  await page.getByRole('button', { name: 'Fit board' }).click();
  return { host, folder, finish: async () => { await host.stop(); await cleanup(folder); } };
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard.slice());
export async function open(page: Page, id: string) {
  await node(page, id).getByRole('button', { name: /Open live|Play on the board/ }).click();
  await expect(node(page, id).locator('.link-live-embed iframe')).toBeVisible();
  // The card grows to its live size and the page behind the frame loads.
  await expect(page.frameLocator(`.react-flow__node[data-id="${id}"] iframe`).getByRole('button', { name: 'Play' })).toBeVisible();
}
/** Waits until the board stops moving, then presses the middle of a frame with the mouse, as a person does, and says what the page behind it heard. */
export async function press(page: Page, id: string, at = { x: .5, y: .5 }) {
  const frame = node(page, id).locator('.link-live-embed iframe'), cover = node(page, id).locator('.link-live-cover');
  // The page that lost the focus to another card waits behind a cover; one press puts it back in use, as for a person.
  if (await cover.count()) { await cover.click(); await expect(cover).toHaveCount(0); }
  let box = (await frame.boundingBox())!;
  await expect.poll(async () => { const was = box; box = (await frame.boundingBox())!; return JSON.stringify(was) === JSON.stringify(box); }).toBe(true);
  const before = (await heard(page)).length, x = box.x + box.width * at.x, y = box.y + box.height * at.y;
  await page.mouse.move(x - 12, y - 8); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up();
  await expect.poll(() => heard(page).then(list => list.slice(before))).toEqual(['mousedown', 'mouseup', 'click']);
}

