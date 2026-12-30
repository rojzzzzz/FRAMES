import { once } from 'node:events';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import { cleanup, object, project } from '../helpers';
import { agentId } from '../../src/server/agent';
import { board, node, saved } from './canvas';

const at = (id: string, x: number, y: number, text: string) =>
  ({ ...object(id), content: { text }, geometry: { x, y, width: 200, height: 160, rotation: 0 } });
/** Three notes and a pen drawing close together, and one note far to their right that no loop here reaches. */
const seed = [
  at('price', 0, 0, 'Price list'), at('a', 260, 0, 'Customer A'), at('b', 0, 220, 'Customer B'),
  { ...object('pen', 'stroke'), content: { text: '', points: [[0, 1], [0.5, 0], [1, 1], [0, 0.5], [1, 0.5]] as [number, number][] },
    geometry: { x: 260, y: 220, width: 200, height: 160, rotation: 0 }, style: { fill: 'transparent', stroke: '#16171a', color: '#16171a', strokeWidth: 4 } },
  at('far', 1500, 100, 'Launch party'),
];
const CLUSTER = ['price', 'a', 'b', 'pen'];

async function open() {
  const folder = await project('Circle area '), store = await ProjectStore.open(folder), payloads: unknown[] = [];
  const agent: AgentAdapter = { async open() { return { async run(payload) { payloads.push(payload); return { status: 'completed', explanation: 'Looked at it.' }; } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: agent }));
  await store.change({ id: 'seed', commands: seed.map(create => ({ type: 'create' as const, object: create })) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
  return { get browserUrl() { return server.hostLink(`http://127.0.0.1:${address.port}/`); }, url: `http://127.0.0.1:${address.port}/`, store, payloads, async stop() {
    const closed = once(server, 'close');
    server.close(); server.closeAllConnections(); await closed; await server.idleAgentTasks(); await store.idle(); await cleanup(folder);
  } };
}
const panelOf = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const circleButton = (page: Page) => panelOf(page).getByRole('button', { name: 'Circle part of the board', exact: true });
const messageField = (page: Page) => panelOf(page).getByRole('combobox', { name: 'Message' });
async function viewSettled(page: Page) {
  const view = () => page.locator('.react-flow__viewport').getAttribute('style');
  await expect.poll(async () => { const first = await view(); await page.waitForTimeout(120); return first === await view(); }).toBe(true);
}
async function discuss(page: Page, url: string) {
  await page.goto(url); await saved(page); await viewSettled(page);
  await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
  await expect(messageField(page)).toBeFocused();
}

const chipOf = (page: Page) => panelOf(page).locator('.composer-area');
const removeArea = (page: Page) => panelOf(page).getByRole('button', { name: 'Remove circled area', exact: true });
const loops = (page: Page) => page.locator('.area-loop path');
/** Where a loop drawn around these objects goes: a box `margin` pixels outside all of them, on screen. */
async function around(page: Page, ids: string[], margin = 24) {
  const boxes = await Promise.all(ids.map(async id => (await node(page, id).boundingBox())!));
  const left = Math.min(...boxes.map(b => b.x)) - margin, top = Math.min(...boxes.map(b => b.y)) - margin;
  const right = Math.max(...boxes.map(b => b.x + b.width)) + margin, bottom = Math.max(...boxes.map(b => b.y + b.height)) + margin;
  return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }, { x: left, y: top + 8 }];
}
async function draw(page: Page, points: { x: number; y: number }[]) {
  const [first, ...rest] = points;
  await page.mouse.move(first!.x, first!.y); await page.mouse.down();
  for (const point of rest) await page.mouse.move(point.x, point.y, { steps: 8 });
  await page.mouse.up();
}
async function circle(page: Page, ids: string[], margin?: number) {
  await circleButton(page).click();
  await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'true');
  await draw(page, await around(page, ids, margin));
}
async function expectOutlined(page: Page, ids: string[]) {
  for (const { id } of seed) {
    if (ids.includes(id)) await expect(node(page, id)).toHaveClass(/\bcircled\b/);
    else await expect(node(page, id)).not.toHaveClass(/\bcircled\b/);
  }
}

test('the circle button turns circling on, stays pressed, and a second press or Escape cancels', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    const button = circleButton(page);
    await expect(button).toHaveAttribute('title', 'Circle part of the board');
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click(); await page.keyboard.press('Escape');
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    // Escape ended circling only: the discussion stays open.
    await expect(panelOf(page)).toBeVisible();
  } finally { await host.stop(); }
});

test('a loop catches the objects mostly inside it, pen drawings too, and attaches them as a chip', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, CLUSTER);
    // Circling ends on its own, and the message box takes the focus back.
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(chipOf(page)).toHaveText('4 objects');
    await expect(messageField(page)).toBeFocused();
    await expectOutlined(page, CLUSTER);
    await expect(loops(page)).toHaveCount(1);
    // The loop is no drawing: the board holds what it held.
    await saved(page);
    expect((await board(page, host.url)).objects).toHaveLength(seed.length);

    await removeArea(page).click();
    await expect(chipOf(page)).toHaveCount(0);
    await expect(loops(page)).toHaveCount(0);
    await expectOutlined(page, []);
    await expect(messageField(page)).toBeFocused();
  } finally { await host.stop(); }
});

test('one object gives the chip its name, and Escape in the message box removes it', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, ['price'], 12);
    await expect(chipOf(page)).toHaveText('Price list');
    await expectOutlined(page, ['price']);
    await page.keyboard.press('Escape');
    await expect(chipOf(page)).toHaveCount(0);
    await expect(panelOf(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panelOf(page)).toHaveCount(0);
  } finally { await host.stop(); }
});

test('a loop that catches nothing disappears and circling goes on; Escape in mid-drag cancels', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circleButton(page).click();
    await draw(page, [{ x: 40, y: 120 }, { x: 140, y: 120 }, { x: 140, y: 180 }, { x: 40, y: 180 }]);
    await expect(page.locator('.area-loop.missed')).toHaveCount(1);
    await expect(loops(page)).toHaveCount(0);
    await expect(chipOf(page)).toHaveCount(0);
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'true');

    const [first, second, third] = await around(page, CLUSTER);
    await page.mouse.move(first!.x, first!.y); await page.mouse.down();
    await page.mouse.move(second!.x, second!.y, { steps: 8 }); await page.mouse.move(third!.x, third!.y, { steps: 8 });
    await expect(loops(page)).toHaveCount(1);
    await page.keyboard.press('Escape'); await page.mouse.up();
    await expect(loops(page)).toHaveCount(0);
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(chipOf(page)).toHaveCount(0);
  } finally { await host.stop(); }
});

test('circling again starts over, and dragging over objects neither moves nor selects them', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, ['price'], 12);
    await expect(chipOf(page)).toHaveText('Price list');
    const before = (await board(page, host.url)).objects.map(o => o.geometry);
    await circleButton(page).click();
    await expect(chipOf(page)).toHaveCount(0);
    await expectOutlined(page, []);
    // The drag starts on a note, not on empty canvas.
    const price = (await node(page, 'price').boundingBox())!;
    const points = await around(page, CLUSTER);
    await draw(page, [{ x: price.x + price.width / 2, y: price.y + price.height / 2 }, ...points.slice(0, 4), points[0]!]);
    await expect(chipOf(page)).toHaveText('4 objects');
    await saved(page);
    expect((await board(page, host.url)).objects.map(o => o.geometry)).toEqual(before);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  } finally { await host.stop(); }
});

const sentChip = (page: Page, label: string) => panelOf(page).getByRole('button', { name: `Circled area: ${label}`, exact: true });
/** Writes a message that mentions the agent through the `@` list, and sends it. */
async function ask(page: Page, question: string) {
  await messageField(page).pressSequentially('@Cod');
  await panelOf(page).getByRole('option', { name: 'Codex' }).click();
  await messageField(page).pressSequentially(question);
  await messageField(page).press('Enter');
}
async function send(page: Page, text: string) { await messageField(page).fill(text); await messageField(page).press('Enter'); }

test('sending posts the area in the open conversation, and the agent gets what is in it', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, CLUSTER);
    await ask(page, 'which of these fit together?');
    await expect(sentChip(page, '4 objects')).toHaveText('4 objects');
    // The loop leaves the board with the message, and is never saved as a drawing.
    await expect(chipOf(page)).toHaveCount(0);
    await expect(loops(page)).toHaveCount(0);
    await expectOutlined(page, []);
    await saved(page);
    const after = await board(page, host.url);
    expect(after.objects).toHaveLength(seed.length);
    expect(after.discussions.map(d => d.origin.objectId)).toEqual([null]);
    const [message] = after.discussions[0]!.messages;
    expect(message!.area!.objectIds).toEqual(CLUSTER);
    expect(message!.area!.points.length).toBeGreaterThanOrEqual(3);
    expect(message!.area!.points.length).toBeLessThanOrEqual(64);
    await expect.poll(() => host.payloads.length).toBe(1);
    expect(host.payloads[0]).toMatchObject({ area: { objects: [
      { id: 'price', title: 'Price list' }, { id: 'a', title: 'Customer A' }, { id: 'b', title: 'Customer B' }, { id: 'pen', type: 'stroke' },
    ] } });

    // Without a mention it is an ordinary message with the area attached.
    await circle(page, ['price'], 12);
    await send(page, 'Is this still right?');
    await expect(sentChip(page, 'Price list')).toHaveText('Price list');
    await saved(page);
    expect((await board(page, host.url)).discussions[0]!.messages.at(-1)!.area!.objectIds).toEqual(['price']);
    expect(host.payloads).toHaveLength(1);
  } finally { await host.stop(); }
});

test('the chip on a sent message shows the area again, moving the view to it when it is off screen, even after a reload', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, CLUSTER);
    await send(page, 'Keep an eye on these');
    await saved(page);
    await page.reload(); await saved(page); await viewSettled(page);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const view = () => page.locator('.react-flow__viewport').getAttribute('style');

    // On screen already: the view stays where it is.
    await viewSettled(page);
    const before = await view();
    await sentChip(page, '4 objects').click();
    await expect(loops(page)).toHaveCount(1);
    await expectOutlined(page, CLUSTER);
    expect(await view()).toBe(before);
    await expect(loops(page)).toHaveCount(0, { timeout: 4000 });
    await expectOutlined(page, []);

    // Dragged out of sight with the Hand tool, it is brought back beside the discussion.
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Hand', exact: true }).click();
    await draw(page, [{ x: 40, y: 500 }, { x: 740, y: 500 }]);
    await draw(page, [{ x: 40, y: 500 }, { x: 740, y: 500 }]);
    await expect(node(page, 'price')).not.toBeInViewport();
    await sentChip(page, '4 objects').click();
    const panel = panelOf(page);
    for (const id of CLUSTER) await expect.poll(async () => {
      const box = await node(page, id).boundingBox(), discussion = await panel.boundingBox();
      return !!box && box.x >= 0 && box.x + box.width <= discussion!.x && box.y >= 0;
    }).toBe(true);
    await expect(loops(page)).toHaveCount(1);
  } finally { await host.stop(); }
});

test('closing the panel drops the attached area, as it drops the unsent text', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await send(page, 'First thought');
    await circle(page, ['price'], 12);
    await panelOf(page).getByRole('button', { name: 'Close discussion', exact: true }).click();
    await expect(loops(page)).toHaveCount(0);
    await expectOutlined(page, []);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(chipOf(page)).toHaveCount(0);
  } finally { await host.stop(); }
});

/** Draws with one finger, as a touch screen reports it. */
async function fingerDraw(page: Page, points: { x: number; y: number }[]) {
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await touch('touchStart', points[0]);
  for (let i = 1; i < points.length; i++) for (let step = 1; step <= 8; step++) {
    const from = points[i - 1]!, to = points[i]!;
    await page.waitForTimeout(16);
    await touch('touchMove', { x: from.x + (to.x - from.x) * step / 8, y: from.y + (to.y - from.y) * step / 8 });
  }
  // The finger rests before it lifts: one still moving reads as a fling, and the next tap only stops it.
  await page.waitForTimeout(200); await touch('touchMove', points.at(-1)); await page.waitForTimeout(100);
  await touch('touchEnd');
}

for (const colorScheme of ['light', 'dark'] as const) {
test(`on a narrow touch screen in ${colorScheme}, one finger draws the loop and the panel makes way for it`, async ({ browser }) => {
  const host = await open(), context = await browser.newContext({ hasTouch: true, colorScheme, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await discuss(page, host.browserUrl);
    const panel = panelOf(page), height = async () => (await panel.boundingBox())!.height;
    const open = await height();
    await circleButton(page).tap();
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(height).toBeLessThan(open / 2);
    const view = () => page.locator('.react-flow__viewport').getAttribute('style'), before = await view();
    await fingerDraw(page, await around(page, CLUSTER, 10));
    await expect(chipOf(page)).toHaveText('4 objects');
    await expect.poll(height).toBeCloseTo(open, 0);
    // The finger drew; it did not drag the board.
    expect(await view()).toBe(before);
    await expect(loops(page)).toHaveCSS('stroke', colorScheme === 'light' ? 'rgb(82, 51, 170)' : 'rgb(196, 181, 255)');
    await expect(chipOf(page).locator('.area-chip')).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(235, 228, 255)' : 'rgb(53, 44, 80)');

    await messageField(page).fill('These four');
    await panel.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(loops(page)).toHaveCount(0);
    await sentChip(page, '4 objects').tap();
    await expect(loops(page)).toHaveCount(1);
    await expect.poll(height).toBeLessThan(open / 2);
    for (const id of CLUSTER) {
      const box = (await node(page, id).boundingBox())!, top = (await panel.boundingBox())!.y;
      expect(box.y + box.height).toBeLessThanOrEqual(top);
    }
    await expect.poll(height, { timeout: 4000 }).toBeCloseTo(open, 0);
    // Nothing is cut off sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally { await context.close(); await host.stop(); }
});
}

test('while circling, neither a double-click nor a drag with Space held moves the view', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circleButton(page).click();
    // Focus leaves the button, where Space would press it.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    const view = () => page.locator('.react-flow__viewport').getAttribute('style'), before = await view();
    await page.mouse.dblclick(100, 700);
    // Long enough for a zoom to start, were there one.
    await page.waitForTimeout(400);
    expect(await view()).toBe(before);
    await page.keyboard.down('Space');
    await draw(page, await around(page, CLUSTER));
    await page.keyboard.up('Space');
    await expect(chipOf(page)).toHaveText('4 objects');
    expect(await view()).toBe(before);
  } finally { await host.stop(); }
});

test('typing in a circled object keeps the keys there, though the chip is named after it', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, ['price'], 12);
    await node(page, 'price').dblclick();
    await page.keyboard.press('End');
    await page.keyboard.type(' 2027', { delay: 30 });
    await expect(chipOf(page)).toHaveText('Price list 2027');
    await expect(messageField(page)).toHaveValue('');
  } finally { await host.stop(); }
});

test('Escape closes the mention list first, and leaves a dialog to close itself while circling', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, CLUSTER);
    await messageField(page).pressSequentially('@Cod');
    const option = panelOf(page).getByRole('option', { name: 'Codex' });
    await expect(option).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(option).toHaveCount(0);
    await expect(chipOf(page)).toHaveText('4 objects');
    await expect(panelOf(page)).toBeVisible();

    await circleButton(page).click();
    await page.keyboard.press('?');
    const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(list).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'true');
    await circleButton(page).focus();
    await page.keyboard.press('Escape');
    await expect(circleButton(page)).toHaveAttribute('aria-pressed', 'false');
  } finally { await host.stop(); }
});

test('a quick reply leaves the area with the message being written, and a reply takes it along', async ({ page }) => {
  const host = await open();
  try {
    await host.store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'request', text: 'Improve the hero copy', mentions: [] } } }] });
    await host.store.changeAgent(agentId(host.store.boardId, 'Codex'), async () => ({ result: undefined, profile: { name: 'Codex', kind: 'agent' }, request: {
      id: 'answer', taskId: 'request', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'answer', text: 'Which direction?', mentions: [], suggestions: ['Punchier', 'Shorter'], replyTo: 'request' } }],
    } }));
    await discuss(page, host.browserUrl);
    await circle(page, ['price'], 12);
    await panelOf(page).getByRole('group', { name: 'Quick replies' }).getByRole('button', { name: 'Punchier' }).click();
    await saved(page);
    const messages = async () => (await board(page, host.url)).discussions[0]!.messages;
    expect((await messages()).find(m => m.text === 'Punchier @Codex')).not.toHaveProperty('area');
    await expect(chipOf(page)).toHaveText('Price list');

    const question = panelOf(page).locator('article[data-message-id="request"]');
    // By keyboard: the list has scrolled the message under the panel header.
    await question.getByRole('button', { name: 'Reply', exact: true }).first().press('Enter');
    await send(page, 'About this one');
    await saved(page);
    expect((await messages()).find(m => m.text === 'About this one')).toMatchObject({ replyTo: 'request', area: { objectIds: ['price'] } });
    await expect(chipOf(page)).toHaveCount(0);
  } finally { await host.stop(); }
});

test('each conversation keeps the area of its own unsent message', async ({ page }) => {
  const host = await open();
  try {
    await discuss(page, host.browserUrl);
    await circle(page, CLUSTER);
    // The speech bubble on an object opens its own conversation.
    await node(page, 'a').click({ button: 'right' });
    await page.getByRole('menu').getByRole('menuitem', { name: 'Discuss', exact: true }).click();
    await expect(chipOf(page)).toHaveCount(0);
    await expectOutlined(page, []);
    await circle(page, ['price'], 12);
    await send(page, 'On this object');
    await saved(page);
    const [about] = (await board(page, host.url)).discussions;
    expect(about).toMatchObject({ origin: { objectId: 'a' }, messages: [{ text: 'On this object', area: { objectIds: ['price'] } }] });

    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(chipOf(page)).toHaveText('4 objects');
    await expectOutlined(page, CLUSTER);
  } finally { await host.stop(); }
});
