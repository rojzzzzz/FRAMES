import { expect, test } from './fixtures';
import { board, center, node, saved } from './canvas';
import { fingers, openPhone, phoneBoard, rested } from './phone';
import { must, object } from '../helpers';

test('one finger moves the board, even from a note, and two fingers zoom it', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), before = await board(page, host.url), start = await rested(page);
    const note = center(must(await node(page, 'price').boundingBox() ?? undefined, 'the note'));
    await fingers(page, [note, { x: note.x + 60, y: note.y + 120 }]);
    const moved = await rested(page);
    expect(moved.x - start.x).toBeGreaterThan(40);
    expect(moved.y - start.y).toBeGreaterThan(90);
    expect(moved.zoom).toBe(start.zoom);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);

    await fingers(page, [{ x: 170, y: 420 }, { x: 90, y: 340 }], [{ x: 220, y: 470 }, { x: 300, y: 550 }]);
    expect((await rested(page)).zoom).toBeGreaterThan(moved.zoom * 1.5);
    await saved(page);
    expect((await board(page, host.url)).objects).toEqual(before.objects);
    await page.context().close();
  } finally { await host.stop(); }
});

test('a drag moves an object only after a tap selected it, and a second finger zooms instead', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    const place = async () => (await board(page, host.url)).objects.find(o => o.id === 'price')!.geometry;
    const at = async () => center(must(await node(page, 'price').boundingBox() ?? undefined, 'the note'));
    const before = await place();
    await node(page, 'price').tap();
    await expect(node(page, 'price')).toHaveClass(/\bselected\b/);
    const view = await rested(page), from = await at();
    await fingers(page, [from, { x: from.x + 70, y: from.y + 90 }]);
    await saved(page);
    const after = await place();
    expect(after.x - before.x).toBeCloseTo(70 / view.zoom, 0);
    expect(after.y - before.y).toBeCloseTo(90 / view.zoom, 0);
    expect(await rested(page)).toEqual(view);

    const middle = await at();
    await fingers(page, [{ x: middle.x - 20, y: middle.y }, { x: middle.x - 80, y: middle.y }], [{ x: middle.x + 20, y: middle.y }, { x: middle.x + 80, y: middle.y }]);
    expect((await rested(page)).zoom).toBeGreaterThan(view.zoom * 1.5);
    await saved(page);
    expect(await place()).toEqual(after);
    await page.context().close();
  } finally { await host.stop(); }
});

test('the board opens on its first section at a readable size, and a tap brings a small note up to full size', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), opened = await rested(page);
    expect(opened.zoom).toBeGreaterThanOrEqual(0.58);
    const title = must(await node(page, 'now').getByRole('textbox', { name: 'Section title' }).boundingBox() ?? undefined, 'the title');
    expect(title.x).toBeGreaterThanOrEqual(0);
    expect(title.y).toBeGreaterThanOrEqual(60);
    await expect(node(page, 'price')).toBeInViewport({ ratio: 0.99 });

    await node(page, 'price').tap();
    const read = await rested(page), box = must(await node(page, 'price').boundingBox() ?? undefined, 'the note');
    expect(read.zoom).toBeGreaterThanOrEqual(1);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // A second tap on what already shows well leaves the view alone.
    await node(page, 'price').tap();
    expect(await rested(page)).toEqual(read);
    await page.context().close();
  } finally { await host.stop(); }
});

test('the empty part of a section is board: a tap there deselects, and only its title selects it', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    await node(page, 'price').tap();
    await rested(page);
    const note = must(await node(page, 'price').boundingBox() ?? undefined, 'the note');
    await page.touchscreen.tap(note.x + 40, note.y + note.height + 40);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
    await node(page, 'now').locator('.section-heading').tap();
    await expect(node(page, 'now')).toHaveClass(/\bselected\b/);
    await page.context().close();
  } finally { await host.stop(); }
});

test('a board without sections opens whole when it can be read that way, and on its first object when it cannot', async ({ browser }) => {
  const at = (id: string, x: number, y: number) => ({ type: 'create', object: { ...object(id), geometry: { x, y, width: 240, height: 180, rotation: 0 } } });
  const small = await phoneBoard([at('one', 1000, 1000), at('two', 1260, 1200)]), wide = await phoneBoard([at('far', 6000, 40), at('first', 500, 0)]);
  try {
    const page = await openPhone(browser, small.url);
    await expect(node(page, 'one')).toBeInViewport({ ratio: 0.99 });
    await expect(node(page, 'two')).toBeInViewport({ ratio: 0.99 });
    await page.goto(wide.url);
    await saved(page);
    expect((await rested(page)).zoom).toBeGreaterThanOrEqual(0.58);
    await expect(node(page, 'first')).toBeInViewport({ ratio: 0.99 });
    await page.context().close();
  } finally { await small.stop(); await wide.stop(); }
});
