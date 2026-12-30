import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Browser, Page } from '@playwright/test';
import { ProjectStore } from '../../src/server/store';
import { createBoardServer } from '../../src/server/http';
import { cleanup, object, project } from '../helpers';
import { expect } from './fixtures';

/** The phone the layout is checked on. A touch screen this narrow gets the phone layout; a narrow desktop window does not. */
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;
type Point = { x: number; y: number };
type Create = { type: 'create'; object: ReturnType<typeof object> & { parent?: string | null } };

const note = (id: string, text: string, parent: string | null, x: number, y: number, width = 240, height = 180): Create =>
  ({ type: 'create', object: { ...object(id), content: { text }, style: { fill: '#d9f8e5', stroke: 'transparent', color: '#16171a' }, parent, geometry: { x, y, width, height, rotation: 0 } } });
const section = (id: string, text: string, x: number, width: number): Create =>
  ({ type: 'create', object: { ...object(id, 'section'), content: { text }, style: { fill: '#ffffff', stroke: '#70776e', color: '#16171a' }, parent: null, geometry: { x, y: 0, width, height: 700, rotation: 0 } } });
/** A board far wider than a phone: two sections side by side, the second one listed first so reading order has to come from their places. */
const BOARD: Create[] = [
  section('later', 'Later', 900, 700), section('now', 'Now', 0, 700),
  note('price', 'Show the price before sign-in', 'now', 40, 60), note('guest', 'Guest checkout comes first', 'now', 360, 60),
  note('mail', 'Send the receipt by mail', 'now', 40, 320), note('gift', 'Gift cards', 'later', 40, 60),
];

/** A host on the phone board, or on `commands`. */
export async function phoneBoard(commands: unknown[] = BOARD) {
  const folder = await project('Phone ');
  const store = await ProjectStore.open(folder), server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret');
  if (commands.length) await store.change({ id: 'seed', commands: commands as never });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { store, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    stop: async () => { server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); } };
}
/** Opens the board in a phone's browser and waits for the view to rest. */
export async function openPhone(browser: Browser, url: string, options: Parameters<Browser['newContext']>[0] = {}) {
  const page = await (await browser.newContext({ ...PHONE, ...options })).newPage();
  await page.goto(url);
  await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
  await rested(page);
  return page;
}
const style = (page: Page) => page.locator('.react-flow__viewport').getAttribute('style');
/** Waits until the canvas stops moving, then returns its view. */
export async function rested(page: Page) {
  await expect.poll(async () => { const first = await style(page); await page.waitForTimeout(150); return first === await style(page); }).toBe(true);
  const [, x, y, zoom] = /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(await style(page) ?? '') ?? [];
  return { x: Number(x), y: Number(y), zoom: Number(zoom) };
}
/** Holds one finger still on the screen, slides it to `to` if given, then lifts it. */
export async function hold(page: Page, at: Point, ms: number, to?: Point) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(ms);
  for (let step = 1; to && step <= 5; step++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + (to.x - at.x) * step / 5, y: at.y + (to.y - at.y) * step / 5 }] }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
/** Real touches: each finger goes along its own line, together. */
export async function fingers(page: Page, ...lines: [from: Point, to: Point][]) {
  const cdp = await page.context().newCDPSession(page), steps = 10;
  const at = (step: number) => lines.map(([from, to], id) => ({ id, x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps }));
  // One finger lands after the other, as on a real screen.
  for (let count = 1; count <= lines.length; count++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0).slice(0, count) });
  for (let step = 1; step <= steps; step++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(step) }); await page.waitForTimeout(16); }
  // The fingers rest before they lift, so nothing reads as a fling.
  await page.waitForTimeout(200); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(steps) }); await page.waitForTimeout(100);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
