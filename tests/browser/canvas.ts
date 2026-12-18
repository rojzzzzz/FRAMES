import { expect, type Locator, type Page } from '@playwright/test';
import type { Board } from '../../src/domain/board';

/** Ways to work the canvas by pointer, as a person does, now that there is no panel for exact numbers. */
export const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
/** Waits until the board has confirmed every change. The bar shows nothing then, so the state is read from its status region. */
export async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
export async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
export const center = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 14 }); await page.mouse.up();
}
/** Moves an object by exactly `to` − `from`: the canvas measures a move from where the drag starts, so a small first nudge starts it. */
async function exactDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + 3, from.y);
  await page.mouse.move(to.x + 3, to.y, { steps: 14 }); await page.mouse.up();
}
/** A point near the top of an object, clear of its corner, side and rotation handles: its own body or title, never an object inside it. */
async function grip(page: Page, id: string) { const box = (await node(page, id).boundingBox())!; return { x: box.x + box.width * 0.3, y: box.y + Math.min(20, box.height * 0.3) }; }
async function zoom(page: Page) { return Number(/scale\(([\d.]+)\)/.exec(await page.locator('.react-flow__viewport').getAttribute('style') ?? '')?.[1] ?? 1); }
/** Stops typing, then waits for the board to be saved and returns an object's saved geometry. */
async function settled(page: Page, url: string, id: string) {
  if (await page.evaluate(() => !!document.activeElement?.matches('textarea, input'))) await page.keyboard.press('Escape');
  await saved(page);
  // The view animates to fit the board when it opens; a drag during that animation is lost.
  const view = () => page.locator('.react-flow__viewport').getAttribute('style');
  await expect.poll(async () => { const first = await view(); await page.waitForTimeout(120); return first === await view(); }).toBe(true);
  return (await board(page, url)).objects.find(o => o.id === id)!.geometry;
}
/** Drags an object by its body until its saved position, relative to its container, is `to`. */
export async function moveTo(page: Page, url: string, id: string, to: { x?: number; y?: number }) {
  const g = await settled(page, url, id), scale = await zoom(page), from = await grip(page, id);
  await exactDrag(page, from, { x: from.x + ((to.x ?? g.x) - g.x) * scale, y: from.y + ((to.y ?? g.y) - g.y) * scale }); await saved(page);
}
/** Drags an unrotated object's bottom-right corner until it is `width` × `height`. */
export async function resizeTo(page: Page, url: string, id: string, width: number, height: number) {
  const g = await settled(page, url, id), scale = await zoom(page);
  const at = await grip(page, id); await page.mouse.click(at.x, at.y);
  const from = center((await node(page, id).getByRole('button', { name: 'Resize right bottom', exact: true }).boundingBox())!);
  await drag(page, from, { x: from.x + (width - g.width) * scale, y: from.y + (height - g.height) * scale }); await saved(page);
}
/** Right-clicks `target` and runs a menu item. */
export async function menuItem(page: Page, target: Locator, item: string) {
  await target.click({ button: 'right' });
  if (['Bring to front', 'Bring forward', 'Send backward', 'Send to back'].includes(item)) await page.getByRole('menuitem', { name: 'Arrange' }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: item, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}
/** Turns an unrotated object to `degrees` by its rotation handle, holding Shift so it snaps to 15-degree steps. */
export async function rotateTo(page: Page, id: string, degrees: number) {
  await node(page, id).click();
  const handle = center((await node(page, id).getByRole('button', { name: 'Rotate object', exact: true }).boundingBox())!), middle = center((await node(page, id).locator('.canvas-object').boundingBox())!);
  const radius = Math.hypot(handle.x - middle.x, handle.y - middle.y), angle = (degrees - 90) * Math.PI / 180;
  // Shift goes down after the handle is grabbed: held before, it starts the canvas's box selection instead.
  await page.mouse.move(handle.x, handle.y); await page.mouse.down(); await page.keyboard.down('Shift');
  await page.mouse.move(middle.x + radius * Math.cos(angle), middle.y + radius * Math.sin(angle), { steps: 14 }); await page.mouse.up(); await page.keyboard.up('Shift');
  await saved(page);
}
/** Zooms the canvas out by its control, so large objects fit in the window. */
export async function zoomOut(page: Page, times = 1) { for (let i = 0; i < times; i++) await page.locator('.react-flow__controls-zoomout').click(); }
export async function zoomIn(page: Page, times = 1) { for (let i = 0; i < times; i++) await page.locator('.react-flow__controls-zoomin').click(); }
