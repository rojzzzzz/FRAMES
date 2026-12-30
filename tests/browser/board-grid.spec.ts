import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { saved } from './canvas';

const dots = (page: Page) => page.locator('.board-grid-dots');
const viewport = async (page: Page) => { const [, x, y, zoom] = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\) scale\(([\d.e]+)\)/.exec((await page.locator('.react-flow__viewport').getAttribute('style'))!)!; return { x: Number(x), y: Number(y), zoom: Number(zoom) }; };
const wheel = (page: Page, init: { deltaX?: number; deltaY?: number; ctrlKey?: boolean }) => page.evaluate(init => document.querySelector('.react-flow__pane')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 400, clientY: 400, ...init })), init);
const willChange = (page: Page) => dots(page).evaluate(box => getComputedStyle(box).willChange);
/** Everything about the dots box that is not its transform: what a pan must leave alone. */
const drawing = (page: Page) => dots(page).evaluate(box => ({ tile: box.style.getPropertyValue('--grid-tile'), radius: box.style.getPropertyValue('--grid-radius'), image: getComputedStyle(box).backgroundImage, size: getComputedStyle(box).backgroundSize, width: box.style.width, height: box.style.height }));

async function board(page: Page, url: string, wheelMode: 'pan' | 'zoom') {
  await page.goto(url); await page.evaluate(mode => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: mode })), wheelMode); await page.reload(); await saved(page);
  await expect(dots(page)).toHaveCount(1);
}

test('panning moves the dots with a transform and does not redraw them; zooming redraws them', async ({ page }) => {
  const folder = await project('Grid pan '), host = await startHost(folder);
  try {
    await board(page, host.browserUrl, 'pan');
    const rest = await drawing(page), before = await dots(page).evaluate(box => box.style.transform), view = await viewport(page);
    expect(Number.parseFloat(rest.tile)).toBeCloseTo(20 * view.zoom, 3);
    await wheel(page, { deltaX: 7, deltaY: 3 });
    await expect.poll(async () => (await viewport(page)).x).not.toBe(view.x);
    expect(await dots(page).evaluate(box => box.style.transform)).not.toBe(before);
    expect(await drawing(page)).toEqual(rest);
    // A pan gets the box its own layer, so moving it costs the compositor a transform and nothing is drawn again.
    expect(await willChange(page)).toBe('transform');
    await wheel(page, { ctrlKey: true, deltaY: -40 });
    await expect.poll(async () => (await viewport(page)).zoom).toBeGreaterThan(view.zoom);
    const zoomed = await viewport(page);
    // A zoom draws the dots at a new size every frame, which a layer of its own made slower (LK-19): it gives the layer up while the zoom changes.
    expect(await willChange(page)).toBe('auto');
    expect(Number.parseFloat((await drawing(page)).tile)).toBeCloseTo(20 * zoomed.zoom, 3);
    expect(zoomed.zoom).not.toBe(view.zoom);
    // While the board moves its box sits on whole pixels, which the browser draws faster; a moment after it stops the box takes its exact place.
    const exact = (page: Page) => dots(page).evaluate(box => box.style.transform);
    await wheel(page, { deltaX: 5 });
    await expect.poll(async () => /\./.test(await exact(page))).toBe(false);
    await expect.poll(async () => /\./.test(await exact(page)), { timeout: 3000 }).toBe(true);
  } finally { await host.stop(); await cleanup(folder); }
});

test('the dots lie half a cell from the board origin at any pan, and only there', async ({ page }) => {
  const folder = await project('Grid place '), host = await startHost(folder);
  try {
    await board(page, host.browserUrl, 'pan');
    for (const [dx, dy] of [[0, 0], [13, 6], [-37, 21]] satisfies [number, number][] as [number, number][]) {
      if (dx !== 0 || dy !== 0) await wheel(page, { deltaX: dx, deltaY: dy });
      await page.waitForTimeout(400);
      const { x, y, zoom } = await viewport(page), surface = (await page.locator('.react-flow').boundingBox())!;
      // A dot at the middle of the board's cell 6 and 8 (board 10.625 + 20 k), and the empty point halfway to the next dot.
      const at = (cellX: number, cellY: number) => ({ x: Math.round(surface.x + x + (10.625 + 20 * cellX) * zoom), y: Math.round(surface.y + y + (10.625 + 20 * cellY) * zoom) });
      const dot = at(6, 8), empty = { x: dot.x + 10, y: dot.y + 10 };
      const shot = (await page.screenshot({ clip: { x: dot.x - 3, y: dot.y - 3, width: 24, height: 24 } })).toString('base64');
      const [ink, gap] = await page.evaluate(async ([data, size]) => {
        const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixel = (px: number, py: number) => { const data = context.getImageData(px, py, 1, 1).data; return data[0]! + data[1]! + data[2]!; };
        let darkest = Infinity; for (let py = 0; py < 7; py++) for (let px = 0; px < 7; px++) darkest = Math.min(darkest, pixel(px, py));
        return [darkest, pixel(size, size)];
      }, [shot, 13] as const);
      // Light theme: the canvas is rgb(245, 246, 243) and a dot rgb(181, 188, 178), so a dot is a few tens of units darker than the empty canvas.
      expect(gap, `empty point at ${empty.x},${empty.y}`).toBe(245 + 246 + 243);
      expect(ink, `dot at ${dot.x},${dot.y}`).toBeLessThan(245 + 246 + 243 - 40);
    }
  } finally { await host.stop(); await cleanup(folder); }
});
