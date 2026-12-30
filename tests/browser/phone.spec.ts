import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { board, center, node, saved } from './canvas';
import { fingers, hold, openPhone, phoneBoard, reportHold, rested } from './phone';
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

/** A phone's keyboard shrinks the visible part of the page and leaves the page itself as it was. */
const keyboard = (page: Page, top: number) => page.evaluate(top => { Object.defineProperty(visualViewport!, 'height', { configurable: true, value: top }); visualViewport!.dispatchEvent(new Event('resize')); }, top);
const tools = (page: Page, name: string) => page.getByRole('toolbar', { name, exact: true });
const tool = (page: Page, name: string) => page.getByRole('toolbar').getByRole('button', { name, exact: true });
/** The controls a finger is offered now, and those too small for one. */
async function controls(page: Page) {
  return page.locator('button:visible, select:visible, input:visible:not([readonly], [type=range])').evaluateAll(all => all
    .filter(control => getComputedStyle(control).pointerEvents !== 'none' && !control.closest('.react-flow__node'))
    .map(control => { const box = control.getBoundingClientRect(); return { name: control.getAttribute('aria-label') ?? control.textContent, width: Math.round(box.width), height: Math.round(box.height) }; }));
}
async function expectRoomForFingers(page: Page) {
  const offered = await controls(page);
  expect(offered.length).toBeGreaterThan(3);
  expect(offered.filter(control => control.width < 44 || control.height < 44)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const [width, height] of [[390, 700], [320, 640], [740, 360]] as const) test(`one bar offers everything the board can do, each with a word, at ${width} × ${height}`, async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url, { viewport: { width, height } });
    await expect(page.getByRole('toolbar')).toHaveCount(1);
    await expect(tools(page, 'Board tools').getByRole('button')).toHaveText(['Discuss', 'Draw', '', 'Undo', 'All']);
    await expectRoomForFingers(page);
    await tool(page, 'Add').tap();
    await expect(tools(page, 'Board tools').locator('.phone-tray').getByRole('button')).toHaveText(['Note', 'Text', 'Photo or file', 'Link', 'Shape', 'Sticker', 'Section']);
    await expectRoomForFingers(page);
    for (const picker of ['Shape', 'Sticker', 'Link']) {
      await tool(page, picker).tap();
      await expectRoomForFingers(page);
      await tool(page, 'Back').tap();
    }
    // Touching the board puts the choices away.
    await page.touchscreen.tap(5, 200);
    await expect(page.locator('.phone-tray')).toHaveCount(0);
    await tool(page, 'All').tap();
    await rested(page);
    for (const id of ['now', 'later']) await expect(node(page, id)).toBeInViewport({ ratio: 0.99 });
    await page.context().close();
  } finally { await host.stop(); }
});

test('a new note opens at reading size with typing started, and the bar becomes text sizes and Done', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    await tool(page, 'Add').tap();
    await tool(page, 'Note').tap();
    await expect(tools(page, 'Text tools').getByRole('button')).toHaveText(['S', 'M', 'L', 'XL', '']);
    await expectRoomForFingers(page);
    await page.keyboard.type('Ask Ana about refunds');
    expect((await rested(page)).zoom).toBeGreaterThanOrEqual(1);
    // Half the screen is left for the keyboard.
    const typed = page.locator('.react-flow__node.selected'), box = must(await typed.boundingBox() ?? undefined, 'the new note');
    expect(box.y).toBeGreaterThanOrEqual(60);
    expect(box.y + box.height).toBeLessThan(422);
    await tool(page, 'Large').tap();
    await expect(tool(page, 'Large')).toHaveAttribute('aria-pressed', 'true');
    // Choosing a size does not end the typing.
    await page.keyboard.type(' today');
    await tool(page, 'Done').tap();
    await expect(tools(page, 'Object tools')).toBeVisible();
    // With the keyboard gone the note moves down, clear of the title.
    await rested(page);
    const turn = must(await typed.getByRole('button', { name: 'Rotate object' }).boundingBox() ?? undefined, 'the rotate handle');
    expect(turn.y).toBeGreaterThanOrEqual(60);
    await saved(page);
    const added = (await board(page, host.url)).objects.find(o => o.content.text === 'Ask Ana about refunds today');
    expect(added).toMatchObject({ type: 'note', style: { textSize: 24 } });
    await page.context().close();
  } finally { await host.stop(); }
});

test('the add choices put text, a shape, a sticker, a link and a section on the board', async ({ browser }) => {
  const host = await phoneBoard([]);
  try {
    const page = await openPhone(browser, host.url), kinds = async () => (await board(page, host.url)).objects.map(o => o.type).sort();
    const add = async (...path: string[]) => { await tool(page, 'Add').tap(); for (const name of path) await tool(page, name).tap(); };
    await add('Text'); await page.keyboard.type('Plan'); await tool(page, 'Done').tap(); await page.touchscreen.tap(60, 640);
    await add('Shape', 'Circle'); await tool(page, 'Done').tap(); await page.touchscreen.tap(60, 640);
    await add('Sticker', 'Rocket'); await page.touchscreen.tap(60, 640);
    await add('Section'); await page.touchscreen.tap(60, 640);
    await add('Link');
    await page.getByRole('textbox', { name: 'Link' }).fill('https://example.invalid/');
    await tool(page, 'Add link').tap();
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(['link', 'section', 'shape', 'sticker', 'text']);
    await page.context().close();
  } finally { await host.stop(); }
});

test('tapping an object turns the bar into its actions, and tapping the board turns it back', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), price = async () => (await board(page, host.url)).objects.find(o => o.id === 'price');
    await node(page, 'price').tap();
    await rested(page);
    await expect(tools(page, 'Object tools').getByRole('button')).toHaveText(['Edit', 'Color', 'Discuss', 'More']);
    await expectRoomForFingers(page);
    await tool(page, 'Color').tap();
    await expectRoomForFingers(page);
    await tool(page, 'Lilac').tap();
    await expect(tool(page, 'Lilac')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await price())?.style.fill).toBe('#ebe4ff');

    await tool(page, 'More').tap();
    await expect(page.locator('.phone-tray').getByRole('button')).toHaveText(['Select more', 'Duplicate', 'Copy', 'To front', 'To back', 'Rename', 'Delete']);
    await expectRoomForFingers(page);
    await tool(page, 'To front').tap();
    await expect.poll(async () => (await board(page, host.url)).order.at(-1)).toBe('price');
    await tool(page, 'More').tap();
    await tool(page, 'Duplicate').tap();
    await expect.poll(async () => (await board(page, host.url)).objects.filter(o => o.content.text === 'Show the price before sign-in').length).toBe(2);
    await tool(page, 'More').tap();
    await tool(page, 'Delete').tap();
    await expect.poll(async () => (await board(page, host.url)).objects.filter(o => o.content.text === 'Show the price before sign-in').length).toBe(1);
    await expect(tools(page, 'Board tools')).toBeVisible();

    await tool(page, 'All').tap();
    await rested(page);
    await node(page, 'guest').tap();
    await tool(page, 'Edit').tap();
    await page.keyboard.type('!');
    await tool(page, 'Done').tap();
    await expect.poll(async () => (await board(page, host.url)).objects.find(o => o.id === 'guest')?.content.text).toBe('Guest checkout comes first!');
    await page.context().close();
  } finally { await host.stop(); }
});

test('Undo keeps its place while Redo waits beside it, until the next change', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), left = async () => (await board(page, host.url)).objects.filter(o => ['price', 'guest'].includes(o.id)).length;
    for (const id of ['price', 'guest']) {
      await node(page, id).tap(); await tool(page, 'More').tap(); await tool(page, 'Delete').tap(); await saved(page);
      await tool(page, 'All').tap(); await rested(page);
    }
    await expect.poll(left).toBe(0);
    const place = must(await tool(page, 'Undo').boundingBox() ?? undefined, 'Undo');
    await tool(page, 'Undo').tap();
    await expect(tool(page, 'Redo')).toBeVisible();
    expect(await tool(page, 'Undo').boundingBox()).toEqual(place);
    await tool(page, 'Undo').tap();
    await expect.poll(left).toBe(2);
    // Redo stays Redo while the host answers, so a second tap never lands on All.
    await page.route('**/api/commands', async route => { await new Promise(resolve => setTimeout(resolve, 600)); await route.continue(); });
    await tool(page, 'Redo').tap();
    await expect(tool(page, 'Redo')).toBeDisabled();
    await expect.poll(left).toBe(1);
    await expect(tool(page, 'Redo')).toBeEnabled();
    // The next change leaves nothing to redo.
    await tool(page, 'Add').tap(); await tool(page, 'Sticker').tap(); await page.locator('.phone-tray').getByRole('button').nth(1).tap();
    await page.touchscreen.tap(5, 300);
    await expect(tool(page, 'All')).toBeVisible();
    await page.context().close();
  } finally { await host.stop(); }
});

test('drawing takes over the bar with colours, Undo and Done', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), strokes = async () => (await board(page, host.url)).objects.filter(o => o.type === 'stroke');
    await tool(page, 'Draw').tap();
    expect(await tools(page, 'Drawing tools').getByRole('button').evaluateAll(all => all.map(button => button.getAttribute('aria-label')))).toEqual(['Ink', 'Lilac', 'Mint', 'Coral', 'Undo', 'Done']);
    await expectRoomForFingers(page);
    await tool(page, 'Lilac').tap();
    const view = await rested(page);
    await fingers(page, [{ x: 80, y: 300 }, { x: 300, y: 420 }]);
    await expect.poll(async () => (await strokes()).map(o => o.style.stroke)).toEqual(['#9165ee']);
    expect(await rested(page)).toEqual(view);
    await tool(page, 'Undo').tap();
    await expect.poll(async () => (await strokes()).length).toBe(0);
    await tool(page, 'Done').tap();
    await expect(tools(page, 'Board tools')).toBeVisible();
    await page.context().close();
  } finally { await host.stop(); }
});

const menu = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

test('the board name is always there and leads to its sections, in the order they are read', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url, { viewport: { width: 320, height: 700 } }), place = page.getByRole('banner').getByRole('button').first();
    const { title } = await board(page, host.url);
    await expect(place).toHaveText(title);
    await place.tap();
    await expect(menu(page, 'Sections').getByRole('button')).toHaveText(['Now', 'Later', 'Whole board']);
    await expectRoomForFingers(page);
    await menu(page, 'Sections').getByRole('button', { name: 'Later' }).tap();
    await rested(page);
    await expect(node(page, 'gift')).toBeInViewport({ ratio: 0.99 });
    await expect(node(page, 'price')).not.toBeInViewport();
    await place.tap();
    await menu(page, 'Sections').getByRole('button', { name: 'Whole board' }).tap();
    await rested(page);
    await expect(node(page, 'price')).toBeInViewport({ ratio: 0.99 });
    await expect(node(page, 'gift')).toBeInViewport({ ratio: 0.99 });
    await page.context().close();
  } finally { await host.stop(); }
});

test('the other pill holds the link, mentions, preferences and who is here', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), people = page.getByRole('button', { name: 'People and settings' });
    await people.tap();
    await expect(menu(page, 'People and settings').getByRole('button')).toHaveText([/^Copy link$/, /^Mentions$/, /^Preferences$/, /\(you\)$/]);
    await expectRoomForFingers(page);
    await menu(page, 'People and settings').getByRole('button', { name: 'Preferences' }).tap();
    const preferences = menu(page, 'Preferences');
    await expect(preferences).toBeVisible();
    await expect(menu(page, 'People and settings')).toBeHidden();
    await expectRoomForFingers(page);
    // A phone has neither a mouse wheel nor a keyboard to set up.
    for (const label of ['Mouse wheel', 'Keyboard shortcuts']) await expect(preferences.getByText(label)).toHaveCount(0);
    await preferences.getByRole('button', { name: 'Dark' }).tap();
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
    await page.touchscreen.tap(195, 640);
    await expect(preferences).toBeHidden();

    await people.tap();
    await menu(page, 'People and settings').getByRole('button', { name: 'Mentions' }).tap();
    await expect(menu(page, 'Notifications')).toContainText('No mentions yet');
    await people.tap();
    await menu(page, 'People and settings').getByRole('button', { name: /\(you\)$/ }).tap();
    await expect(page.getByRole('dialog').getByRole('textbox')).toBeVisible();
    await page.context().close();
  } finally { await host.stop(); }
});

const talk = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const LONG_NAME = 'Guest checkout comes first, before anyone is asked to make an account';
/** The phone board with a discussion about a note whose name takes more than one line. */
async function talkingBoard() {
  const host = await phoneBoard(), store = host.store;
  const guest = must(store.read().objects.find(o => o.id === 'guest'), 'the guest note');
  await store.change({ id: 'talk', commands: [
    { type: 'set', objectId: 'guest', field: 'text', value: LONG_NAME, expected: guest.versions.text, incarnation: guest.incarnation },
    { type: 'discuss', discussion: { id: 'about-guest', objectId: 'guest', message: { id: 'first', text: 'Is this for everyone?', mentions: [] } } },
  ] });
  return host;
}

test('a discussion is a page of its own: its whole name, one options button, and the way back', async ({ browser }) => {
  const host = await talkingBoard();
  try {
    const page = await openPhone(browser, host.url);
    await expect(tool(page, 'Discuss, 1 message')).toBeVisible();
    await node(page, 'guest').tap();
    await rested(page);
    await tool(page, 'Discuss, 1 message').tap();
    await expect.poll(() => talk(page).boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await expect(page.getByRole('toolbar')).toHaveCount(0);
    const heading = talk(page).getByRole('heading', { name: LONG_NAME });
    expect(await heading.evaluate(h => h.scrollWidth <= h.clientWidth && h.clientHeight > 30)).toBe(true);
    await expect(talk(page).locator('.discussion-header').getByRole('button')).toHaveCount(2);
    await expectRoomForFingers(page);
    expect(await talk(page).getByRole('combobox', { name: 'Message' }).evaluate(field => getComputedStyle(field).fontSize)).toBe('16px');

    await talk(page).getByRole('button', { name: 'Discussion options' }).tap();
    await expect(page.getByRole('menuitem')).toHaveText(['Rename', 'Move to folder', 'Archive', 'Delete']);
    await expectRoomForFingers(page);
    await page.getByRole('menuitem', { name: 'Move to folder' }).tap();
    await expect(page.getByRole('menuitem', { name: 'New folder' })).toBeVisible();
    await page.keyboard.press('Escape');
    await talk(page).getByRole('combobox', { name: 'Message' }).fill('Yes, everyone');
    await talk(page).getByRole('button', { name: 'Send' }).tap();
    await expect(talk(page).getByText('Yes, everyone')).toBeVisible();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(talk(page)).toHaveCount(0);
    await expect(tool(page, 'Discuss, 2 messages')).toBeVisible();
    await page.context().close();
  } finally { await host.stop(); }
});

test('Discuss with nothing selected lists every discussion, and back leads through the list to the board', async ({ browser }) => {
  const host = await talkingBoard();
  try {
    const page = await openPhone(browser, host.url), list = page.getByRole('navigation', { name: 'Discussions' });
    await tool(page, 'Discuss, 1 message').tap();
    await expect(list.getByRole('button', { name: 'Board discussion' })).toBeVisible();
    await expectRoomForFingers(page);
    await list.getByRole('button', { name: /^Guest checkout comes first/ }).tap();
    await expect(talk(page).getByText('Is this for everyone?')).toBeVisible();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await list.getByRole('button', { name: 'Board discussion' }).tap();
    await expect(talk(page).getByRole('heading', { name: 'Board discussion' })).toBeVisible();
    // Nothing was written yet, so writing starts at once.
    await expect(talk(page).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await page.keyboard.type('Hello'); await page.keyboard.press('Enter');
    await expect(talk(page).getByText('Hello', { exact: true })).toBeVisible();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await list.getByRole('button', { name: 'Board discussion' }).tap();
    // With messages to read, the keyboard stays away.
    await expect(talk(page).getByText('Hello', { exact: true })).toBeVisible();
    await page.waitForTimeout(200);
    await expect(talk(page).getByRole('combobox', { name: 'Message' })).not.toBeFocused();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(list).toBeVisible();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(talk(page)).toHaveCount(0);
    await page.context().close();
  } finally { await host.stop(); }
});

test('what is typed stays above the phone keyboard', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    await tool(page, 'Discuss').tap();
    await page.getByRole('navigation', { name: 'Discussions' }).getByRole('button', { name: 'Board discussion' }).tap();
    await keyboard(page, 508);
    const send = async () => { const box = must(await talk(page).getByRole('button', { name: 'Send' }).boundingBox() ?? undefined, 'Send'); return box.y + box.height; };
    await expect.poll(send).toBeLessThanOrEqual(508);
    await keyboard(page, 844);
    await expect.poll(send).toBeGreaterThan(740);
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await talk(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await tool(page, 'Add').tap(); await tool(page, 'Note').tap(); await keyboard(page, 508);
    await expect.poll(async () => { const box = must(await tool(page, 'Done').boundingBox() ?? undefined, 'Done'); return box.y + box.height; }).toBeLessThanOrEqual(508);
    await page.context().close();
  } finally { await host.stop(); }
});

test('the handles of a selected object fit a finger at any zoom and make way while typing', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), corner = node(page, 'price').getByRole('button', { name: 'Resize right bottom' }), turn = node(page, 'price').getByRole('button', { name: 'Rotate object' });
    const size = async (handle: typeof corner) => { const box = must(await handle.boundingBox() ?? undefined, 'the handle'); return [Math.round(box.width), Math.round(box.height)]; };
    await node(page, 'price').tap();
    await rested(page);
    expect([await size(corner), await size(turn)]).toEqual([[44, 44], [44, 44]]);
    await fingers(page, [{ x: 120, y: 620 }, { x: 160, y: 620 }], [{ x: 280, y: 620 }, { x: 240, y: 620 }]);
    expect((await rested(page)).zoom).toBeLessThan(0.7);
    expect([await size(corner), await size(turn)]).toEqual([[44, 44], [44, 44]]);
    await tool(page, 'Edit').tap();
    await expect(corner).toBeHidden();
    await expect(turn).toBeHidden();
    await page.context().close();
  } finally { await host.stop(); }
});

test('holding an object opens its whole menu, and a scroll or a tap does not', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), menu = page.getByRole('menu', { name: 'Objects' });
    // Safari on an iPhone reports only the touches of a long press, so no context menu may be needed for it.
    await page.evaluate(() => addEventListener('contextmenu', e => { e.preventDefault(); e.stopImmediatePropagation(); }, true));
    const box = must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note'), at = { x: box.x + 60, y: box.y + 60 };
    await fingers(page, [at, { x: at.x, y: at.y - 60 }]);
    await rested(page);
    await expect(menu).toHaveCount(0);
    const moved = must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note'), finger = { x: moved.x + 60, y: moved.y + 60 };
    await hold(page, finger, 750);
    await expect(node(page, 'mail')).toHaveClass(/\bselected\b/);
    await expect(menu).toBeVisible();
    await expect(page.locator('.phone-tray')).toHaveCount(0);
    for (const name of ['Copy', 'Paste', 'Duplicate', 'Rename', 'Discuss', 'Arrange', 'Select more', 'Delete', 'Info']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
    await expect(menu.getByRole('slider', { name: 'Transparency' })).toBeVisible();
    await expect(menu).toBeInViewport({ ratio: 1 });
    // No item looks chosen before a finger chose one, and a keyboard still starts at the first.
    await expect(menu).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Info', exact: true })).toBeFocused();
    await expectRoomForFingers(page);
    await menu.getByRole('menuitem', { name: 'Info', exact: true }).tap();
    await expect(menu.getByText('Created by')).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Back', exact: true }).tap();
    await menu.getByRole('menuitem', { name: 'Arrange', exact: true }).tap();
    const order = (await board(page, host.url)).order;
    await menu.getByRole('menuitem', { name: 'Bring forward', exact: true }).tap();
    await expect(menu).toHaveCount(0);
    await expect.poll(async () => (await board(page, host.url)).order.indexOf('mail')).toBe(order.indexOf('mail') + 1);
    // A tap elsewhere puts the menu away. Going up from the fresh menu starts at its last item.
    await hold(page, finger, 750);
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Info', exact: true })).toBeFocused();
    await page.touchscreen.tap(5, 300);
    await expect(menu).toHaveCount(0);
    await page.context().close();
  } finally { await host.stop(); }
});

const ADDRESS = 'https://example.com/a/long/address/that/covers/the/whole/note';
/** What a finger can land on inside an object, where on it that is, and whether the object is selected first. */
const UNDER_THE_FINGER = [
  { on: 'a link in a note', type: 'note', content: { text: `${ADDRESS} ${ADDRESS}` }, size: [240, 180], at: [0.5, 0.3], under: 'a' },
  { on: 'the play button of a video', type: 'link', content: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', text: 'Video', preview: { status: 'unavailable', site: 'youtube.com' } }, size: [320, 260], at: [0.5, 0.4], under: '.youtube-play' },
  { on: 'the page of an HTML card', type: 'document', content: { text: 'page.html' }, size: [320, 300], at: [0.5, 0.6], under: '.document' },
  { on: 'a handle of a small selected sticker', type: 'sticker', content: { text: '👍' }, size: [80, 80], at: [0.95, 0.95], under: '.resize', selected: true },
  { on: 'the body of a section', type: 'section', content: { text: 'Plan' }, size: [330, 400], at: [0.5, 0.6], under: '.react-flow__pane' },
] as const;
for (const { on, type, content, size: [width, height], at: [x, y], under, ...rest } of UNDER_THE_FINGER) test(`a hold opens the menu on ${on}`, async ({ browser }) => {
  const host = await phoneBoard([]);
  try {
    const asset = await host.store.addAsset(Buffer.from('<!doctype html><h1>Hello</h1>'), 'text/html', 'page.html');
    await host.store.change({ id: 'held', commands: [{ type: 'asset', asset },
      { type: 'create', object: { ...object('held', type), content: type === 'document' ? { ...content, assetId: asset.id } : content, parent: null, geometry: { x: 0, y: 0, width, height, rotation: 0 } } }] as never });
    const page = await openPhone(browser, host.url), held = node(page, 'held');
    if ('selected' in rest) { await held.tap(); await rested(page); }
    const box = must(await held.boundingBox() ?? undefined, 'the object'), finger = { x: box.x + box.width * x, y: box.y + box.height * y };
    expect(await page.evaluate(([finger, under]) => !!document.elementFromPoint(finger.x, finger.y)?.closest(under), [finger, under] as const)).toBe(true);
    const clicks = await page.evaluateHandle(() => { const seen: string[] = []; addEventListener('click', e => seen.push((e.target as Element).tagName), true); return seen; });
    await hold(page, finger, 750);
    await expect(page.getByRole('menu', { name: 'Objects' })).toBeVisible();
    await expect(held).toHaveClass(/\bselected\b/);
    // Lifting the finger that opened the menu is not a tap as well, which could follow the link or land on the menu.
    expect(await clicks.jsonValue()).toEqual([]);
    await page.context().close();
  } finally { await host.stop(); }
});

test('after a hold the same finger moves nothing, not the object, its size or the board', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), menu = page.getByRole('menu', { name: 'Objects' });
    const place = async () => (await board(page, host.url)).objects.find(o => o.id === 'mail')!.geometry, before = await place();
    const slide = async (from: { x: number; y: number }) => {
      const view = await rested(page);
      await hold(page, from, 750, finger => finger.slide({ x: from.x + 60, y: from.y - 80 }));
      await expect(menu).toBeVisible();
      await expect(node(page, 'mail')).toHaveClass(/\bselected\b/);
      expect(await rested(page)).toEqual(view);
      await saved(page);
      expect(await place()).toEqual(before);
      await page.touchscreen.tap(5, 300);
      await expect(menu).toHaveCount(0);
    };
    await slide(center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note')));
    await node(page, 'mail').tap(); await rested(page);
    await slide(center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note')));
    await node(page, 'mail').tap(); await rested(page);
    await slide(center(must(await page.getByRole('button', { name: 'Resize right bottom' }).boundingBox() ?? undefined, 'the corner')));
    await page.context().close();
  } finally { await host.stop(); }
});

test('an unsteady finger or a second one changes nothing about the handle being held', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), menu = page.getByRole('menu', { name: 'Objects' });
    const place = async () => (await board(page, host.url)).objects.find(o => o.id === 'mail')!.geometry, before = await place();
    await node(page, 'mail').tap(); await rested(page);
    for (const name of ['Resize right bottom', 'Rotate object']) {
      const at = center(must(await page.getByRole('button', { name }).boundingBox() ?? undefined, name));
      await hold(page, at, 200, async finger => { await finger.slide({ x: at.x + 5, y: at.y + 3 }); await page.waitForTimeout(600); });
      await expect(menu, name).toBeVisible();
      await saved(page);
      expect(await place(), name).toEqual(before);
      await page.keyboard.press('Escape');
    }
    const corner = center(must(await page.getByRole('button', { name: 'Resize right bottom' }).boundingBox() ?? undefined, 'the corner'));
    await hold(page, corner, 750, async finger => finger.also(center(must(await menu.getByRole('separator').first().boundingBox() ?? undefined, 'the menu')), { x: corner.x - 40, y: corner.y - 40 }));
    await saved(page);
    expect(await place()).toEqual(before);
    // The next finger is free again.
    await page.touchscreen.tap(5, 300);
    await node(page, 'mail').tap(); await rested(page);
    await hold(page, corner, 0, finger => finger.slide({ x: corner.x - 40, y: corner.y - 40 }));
    await expect.poll(async () => (await place()).width).toBeLessThan(before.width);
    await page.context().close();
  } finally { await host.stop(); }
});

for (const [when, ms] of [['before', 200], ['after', 750]] as const) test(`the hold Android reports ${when} ours opens one menu, and still selects a connector`, async ({ browser }) => {
  const host = await phoneBoard();
  try {
    await host.store.change({ id: 'link', commands: [{ type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'price', handle: 'bottom' }, target: { objectId: 'mail', handle: 'top' } }, label: 'then', style: { stroke: '#4f6357', arrow: 'end' } } }] });
    const page = await openPhone(browser, host.url), menu = page.getByRole('menu');
    const label = center(must(await page.getByText('then', { exact: true }).boundingBox() ?? undefined, 'the connector'));
    // Checked before the finger lifts, which on its own would be a tap on the connector.
    await hold(page, label, ms, async () => { await reportHold(page, label); await expect(tools(page, 'Connector tools')).toBeVisible(); });
    await expect(menu).toHaveCount(0);
    const mail = center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note'));
    await hold(page, mail, ms, () => reportHold(page, mail));
    await expect(menu).toHaveCount(1);
    await expect(node(page, 'mail')).toHaveClass(/\bselected\b/);
    await page.context().close();
  } finally { await host.stop(); }
});

test('while a picture is cropped, a hold is for the crop', async ({ browser }) => {
  const host = await phoneBoard([]);
  try {
    const asset = await host.store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#dddddd"/></svg>'), 'image/svg+xml', 'photo.svg');
    await host.store.change({ id: 'photo', commands: [{ type: 'asset', asset }, { type: 'create', object: { ...object('photo', 'image'), content: { text: '', assetId: asset.id }, parent: null, geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 } } }] });
    const page = await openPhone(browser, host.url);
    await node(page, 'photo').locator('.canvas-object').dispatchEvent('dblclick');
    await expect(page.locator('.image-body.nopan')).toBeVisible();
    const at = center(must(await node(page, 'photo').boundingBox() ?? undefined, 'the picture'));
    await hold(page, at, 750, () => reportHold(page, at));
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.image-body.nopan')).toBeVisible();
    await page.context().close();
  } finally { await host.stop(); }
});

test('holding a table cell offers its row and column', async ({ browser }) => {
  const host = await phoneBoard([{ type: 'create', object: { ...object('table', 'shape'), content: { text: '| Name | Price |\n| --- | --- |\n| Tea | 3 |\n| Cake | 5 |', shape: 'table' }, parent: null, geometry: { x: 0, y: 0, width: 330, height: 240, rotation: 0 } } }]);
  try {
    const page = await openPhone(browser, host.url), menu = page.getByRole('menu', { name: 'Objects' });
    await hold(page, center(must(await page.locator('[data-row="1"][data-column="0"]').boundingBox() ?? undefined, 'the cell')), 750);
    await expect(menu.getByRole('menuitem', { name: 'Insert row above' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Delete row' }).tap();
    await expect.poll(async () => must((await board(page, host.url)).objects[0], 'the table').content.text).toBe('| Name | Price |\n| --- | --- |\n| Cake | 5 |');
    await page.context().close();
  } finally { await host.stop(); }
});

test('while typing, taps and long presses in the text belong to the text', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    await node(page, 'price').tap(); await rested(page);
    await tool(page, 'Edit').tap();
    const view = await rested(page);
    await page.setViewportSize({ width: 390, height: 508 });
    const box = must(await node(page, 'price').boundingBox() ?? undefined, 'the price note');
    await page.touchscreen.tap(box.x + 60, box.y + 30);
    expect(await rested(page)).toEqual(view);
    await hold(page, { x: box.x + 60, y: box.y + 30 }, 750);
    await expect(tools(page, 'Text tools')).toBeVisible();
    await expect(page.locator('.phone-tray')).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.context().close();
  } finally { await host.stop(); }
});

test('Select more lets taps add and remove objects, until a tap on the board', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), selected = page.locator('.react-flow__node.selected'), menu = page.getByRole('menu', { name: 'Objects' });
    await hold(page, center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note')), 750);
    await menu.getByRole('menuitem', { name: 'Select more' }).tap();
    await expect(menu).toHaveCount(0);
    await node(page, 'price').tap();
    await expect(selected).toHaveCount(2);
    await node(page, 'mail').tap();
    await expect(selected).toHaveCount(1);
    await expect(node(page, 'price')).toHaveClass(/\bselected\b/);
    await node(page, 'mail').tap();
    await tool(page, 'More').tap();
    await tool(page, 'Group').tap();
    await saved(page);
    const grouped = (await board(page, host.url)).objects, group = must(grouped.find(o => o.type === 'group'), 'the group');
    expect(grouped.filter(o => o.parent === group.id).map(o => o.id).sort()).toEqual(['mail', 'price']);
    // Holding another object adds it instead of starting over, and the menu is for both.
    await tool(page, 'More').tap(); await tool(page, 'Ungroup').tap();
    await node(page, 'price').tap(); await rested(page);
    await tool(page, 'More').tap(); await tool(page, 'Select more').tap();
    await hold(page, center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note')), 750);
    await expect(selected).toHaveCount(2);
    await menu.getByRole('menuitem', { name: 'Group', exact: true }).tap();
    await expect(selected).toHaveCount(1);
    // Tapping the board ends it: the next tap selects one object again.
    await tool(page, 'More').tap(); await tool(page, 'Ungroup').tap();
    await hold(page, center(must(await node(page, 'mail').boundingBox() ?? undefined, 'the mail note')), 750);
    await menu.getByRole('menuitem', { name: 'Select more' }).tap();
    await page.touchscreen.tap(5, 300);
    await expect(selected).toHaveCount(0);
    await node(page, 'price').tap(); await rested(page);
    await expect(selected).toHaveCount(1);
    await page.context().close();
  } finally { await host.stop(); }
});

test('picking several ends once nothing is selected, so the next tap picks one object again', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    await host.store.change({ id: 'link', commands: [{ type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'price', handle: 'bottom' }, target: { objectId: 'mail', handle: 'top' } }, label: 'then', style: { stroke: '#4f6357', arrow: 'end' } } }] });
    const page = await openPhone(browser, host.url), selected = page.locator('.react-flow__node.selected');
    const picksOne = async () => {
      await node(page, 'price').tap(); await rested(page);
      await expect(selected).toHaveCount(1);
      await tool(page, 'More').tap();
      await expect(tool(page, 'Select more')).toBeVisible();
    };
    await node(page, 'mail').tap(); await rested(page);
    await tool(page, 'More').tap(); await tool(page, 'Select more').tap();
    await node(page, 'mail').tap();
    await expect(tools(page, 'Board tools')).toBeVisible();
    await picksOne();
    await tool(page, 'Select more').tap();
    await page.getByText('then', { exact: true }).tap({ force: true });
    await expect(tools(page, 'Connector tools')).toBeVisible();
    await picksOne();
    await page.context().close();
  } finally { await host.stop(); }
});

test('the choices go away when a pill at the top is used, and do not shrink the whole board', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url), place = page.getByRole('banner').getByRole('button').first();
    await tool(page, 'All').tap();
    const whole = await rested(page);
    await tool(page, 'Add').tap();
    await tool(page, 'All').tap();
    expect(await rested(page)).toEqual(whole);
    await tool(page, 'Add').tap();
    await place.tap();
    await expect(page.locator('.phone-tray')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Whole board' })).toBeVisible();
    await place.tap();
    // Putting an error away keeps what was typed.
    await tool(page, 'Add').tap(); await tool(page, 'Link').tap();
    await page.getByRole('textbox', { name: 'Link' }).fill('not an address');
    await tool(page, 'Add link').tap();
    await page.getByRole('alert').getByRole('button', { name: 'Dismiss' }).tap();
    await expect(page.getByRole('textbox', { name: 'Link' })).toHaveValue('not an address');
    await page.context().close();
  } finally { await host.stop(); }
});

test('on its side, a phone keeps the typed note and a typed link in view above the keyboard', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url, { viewport: { width: 740, height: 360 } });
    await tool(page, 'Add').tap(); await tool(page, 'Link').tap(); await keyboard(page, 170);
    const field = must(await page.getByRole('textbox', { name: 'Link' }).boundingBox() ?? undefined, 'the link field');
    expect(Math.round(field.height)).toBe(48);
    expect(field.y).toBeGreaterThanOrEqual(0);
    await keyboard(page, 360); await tool(page, 'Back').tap();
    await tool(page, 'Note').tap(); await rested(page);
    await keyboard(page, 170);
    const typed = must(await page.locator('.react-flow__node.selected').boundingBox() ?? undefined, 'the new note'), bar = must(await page.locator('.phone-bar').boundingBox() ?? undefined, 'the bar');
    expect(bar.y - Math.max(0, typed.y)).toBeGreaterThan(60);
    await expect(page.getByRole('banner').getByRole('button').first()).toBeHidden();
    await page.context().close();
  } finally { await host.stop(); }
});

test('the keyboard closes the choices with Escape and lands back on the tool that opened them', async ({ browser }) => {
  const host = await phoneBoard();
  try {
    const page = await openPhone(browser, host.url);
    await tool(page, 'Add').focus();
    await page.keyboard.press('Enter');
    await tool(page, 'Shape').focus(); await page.keyboard.press('Enter');
    await expect(tool(page, 'Back')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.phone-tray')).toHaveCount(0);
    await expect(tool(page, 'Add')).toBeFocused();
    await tool(page, 'Discuss').focus(); await page.keyboard.press('Enter');
    await talk(page).getByRole('button', { name: 'Back', exact: true }).focus(); await page.keyboard.press('Enter');
    await expect(tool(page, 'Discuss')).toBeFocused();
    await page.context().close();
  } finally { await host.stop(); }
});

test('back returns to the conversation after filing it, and to the list when it is deleted', async ({ browser }) => {
  const host = await talkingBoard();
  try {
    const page = await openPhone(browser, host.url), list = page.getByRole('navigation', { name: 'Discussions' }), back = talk(page).getByRole('button', { name: 'Back', exact: true });
    await tool(page, 'Discuss, 1 message').tap();
    await list.getByRole('button', { name: /^Guest checkout comes first/ }).tap();
    await talk(page).getByRole('button', { name: 'Discussion options' }).tap();
    await page.getByRole('menuitem', { name: 'Move to folder' }).tap();
    await page.getByRole('menuitem', { name: 'New folder' }).tap();
    await page.keyboard.type('Checkout'); await page.keyboard.press('Enter');
    await expect(list.getByText('Checkout', { exact: true })).toBeVisible();
    await back.tap();
    await expect(talk(page).getByText('Is this for everyone?')).toBeVisible();
    await talk(page).getByRole('button', { name: 'Discussion options' }).tap();
    await page.getByRole('menuitem', { name: 'Delete' }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).tap();
    await expect(list).toBeVisible();
    await expect(list.getByRole('button', { name: /^Guest checkout comes first/ })).toHaveCount(0);
    await back.tap();
    await expect(talk(page)).toHaveCount(0);
    await page.context().close();
  } finally { await host.stop(); }
});
