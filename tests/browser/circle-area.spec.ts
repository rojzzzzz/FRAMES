import { once } from 'node:events';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import { cleanup, object, project } from '../helpers';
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
  return { url: `http://127.0.0.1:${address.port}/`, store, payloads, async stop() {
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
    await discuss(page, host.url);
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
    await discuss(page, host.url);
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
    await discuss(page, host.url);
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
    await discuss(page, host.url);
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
    await discuss(page, host.url);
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
