import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import type { MentionPayload } from '../../src/server/mention-context';
import { cleanup, object, project } from '../helpers';
import { node } from './canvas';
import { openPhone, rested } from './phone';

const LONG = 'Our team meets every Monday for a whole hour to plan the week, and most people say it could be much shorter, or maybe just every two weeks.';
const askButton = (page: Page, id: string) => node(page, id).getByRole('button', { name: 'Ask an agent', exact: true });
const bar = (page: Page) => page.getByRole('dialog');
const pill = (page: Page, id: string) => node(page, id).getByRole('status');

/** A fake agent that holds each task until the test releases it, and records what it was asked. */
function fakeAgent(name: string, asked: { agent: string; text: string; origin: string | undefined }[], gates: Map<string, (outcome: AgentOutcome) => void>): AgentAdapter {
  return { async open() { return { async run(raw, { requestId, call }) {
    const payload = raw as MentionPayload, origin = (payload.origin as { id?: string } | null)?.id;
    asked.push({ agent: name, text: payload.request.text, origin });
    if (origin) await call('read_objects', { ids: [origin] });
    return new Promise<AgentOutcome>(resolve => gates.set(requestId, resolve));
  } }; } };
}

type Options = { agents?: string[]; extra?: (store: ProjectStore) => Promise<void> };
/** A host with fake agents and a board of a long note, a sticker and a section. */
async function openBoard({ agents = ['Claude Code', 'Codex'], extra }: Options = {}) {
  const folder = await project('Object actions ');
  const store = await ProjectStore.open(folder);
  const asked: { agent: string; text: string; origin: string | undefined }[] = [], gates = new Map<string, (outcome: AgentOutcome) => void>();
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', agents.length ? connectAgents(Object.fromEntries(agents.map(name => [name, fakeAgent(name, asked, gates)]))) : undefined);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: { ...object('plan'), content: { text: LONG }, geometry: { x: 300, y: 250, width: 276, height: 190, rotation: 0 } } },
    { type: 'create', object: { ...object('smile', 'sticker'), content: { text: '🚀' }, geometry: { x: 700, y: 250, width: 96, height: 96, rotation: 0 } } },
    { type: 'create', object: { ...object('empty'), content: { text: '' }, geometry: { x: 700, y: 450, width: 200, height: 120, rotation: 0 } } },
  ] });
  await extra?.(store);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const release = async (text: string, outcome: AgentOutcome = { status: 'completed', explanation: 'Done.' }) => {
    await expect.poll(() => [...gates.keys()].length).toBeGreaterThan(0);
    const request = store.read().discussions.flatMap(d => d.messages).find(message => message.text === text)!;
    await expect.poll(() => gates.has(request.id)).toBe(true);
    gates.get(request.id)!(outcome);
  };
  return { folder, store, url, asked, release, stop: async () => { server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); } };
}
/** Fits the board in view the way a person opens it, then waits for the view to settle. */
async function ready(page: Page, url: string) {
  await page.goto(url);
  await expect(node(page, 'plan')).toBeVisible();
  await expect.poll(async () => { const style = () => page.locator('.react-flow__viewport').getAttribute('style'); const first = await style(); await page.waitForTimeout(150); return first === await style(); }).toBe(true);
}

test('the mini button shows on hover, on selection and on keyboard focus, and not otherwise', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await expect(askButton(page, 'plan')).toHaveCount(0);
    await node(page, 'plan').hover();
    await expect(askButton(page, 'plan')).toBeVisible();
    await page.mouse.move(5, 500);
    await expect(askButton(page, 'plan')).toHaveCount(0);
    await node(page, 'plan').click();
    await page.mouse.move(5, 500);
    await expect(askButton(page, 'plan')).toBeVisible();
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 500 } });
    await expect(askButton(page, 'plan')).toHaveCount(0);
    await node(page, 'plan').focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expect(askButton(page, 'plan')).toBeVisible();
  } finally { await host.stop(); }
});

const texts = (host: { store: ProjectStore }) => host.store.read().discussions.flatMap(d => d.messages.map(message => message.text));
const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const option = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });

test('with one agent connected, an option is the whole choice and starts exactly one run', async ({ page }) => {
  const host = await openBoard({ agents: ['Codex'] });
  try {
    await ready(page, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).getByRole('button')).toHaveText(['✂️Shorten', '🔍Research', '🎨Draw', '🌐Translate', '💡Explain']);
    await option(page, 'Shorten').dblclick();
    await expect(bar(page)).toHaveCount(0);
    await expect(pill(page, 'plan')).toContainText('Reading');
    await expect.poll(() => texts(host)).toEqual(['@Codex Shorten this in place']);
    await expect.poll(() => host.asked.length).toBe(1);
    await page.waitForTimeout(1500);
    expect(host.asked).toEqual([{ agent: 'Codex', text: '@Codex Shorten this in place', origin: 'plan' }]);
    await host.release('@Codex Shorten this in place');
    await expect(pill(page, 'plan')).toHaveCount(0);
    await node(page, 'plan').hover();
    await expect(askButton(page, 'plan')).toBeVisible();
  } finally { await host.stop(); }
});

test('Translate still asks for its language with one agent, and the language is remembered in this browser', async ({ page }) => {
  const host = await openBoard({ agents: ['Claude Code'] });
  try {
    await ready(page, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await option(page, 'Translate').click();
    await expect(bar(page).getByRole('combobox', { name: 'Translate to' })).toHaveValue('Spanish');
    await expect(bar(page).getByRole('combobox', { name: 'Translate to' }).locator('option')).toHaveText(['Spanish', 'French', 'Portuguese', 'German', 'Italian', 'English', 'Chinese', 'Japanese']);
    await bar(page).getByRole('combobox', { name: 'Translate to' }).selectOption('French');
    await bar(page).getByRole('button', { name: 'Claude Code' }).click();
    await expect.poll(() => texts(host)).toEqual(['@Claude Code Translate this to French and add it as a note in free space beside it']);
    await host.release('@Claude Code Translate this to French and add it as a note in free space beside it');
    await expect(pill(page, 'plan')).toHaveCount(0);
    await page.reload();
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await option(page, 'Translate').click();
    await expect(bar(page).getByRole('combobox', { name: 'Translate to' })).toHaveValue('French');
  } finally { await host.stop(); }
});

test('with two agents the second step picks one; Escape goes back a step, then closes and returns focus to the button', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await expect(askButton(page, 'plan')).toHaveAttribute('aria-expanded', 'true');
    await expect(option(page, 'Shorten')).toBeFocused();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    await expect(option(page, 'Draw')).toBeFocused();
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    await expect(option(page, 'Explain')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveAccessibleName('Explain');
    await expect(bar(page).getByRole('button')).toHaveText(['', 'Claude Code', 'Codex']);
    await expect(bar(page).getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(bar(page).locator('.ttl')).toHaveText('Explain');
    await expect(bar(page).getByRole('button', { name: 'Claude Code' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(bar(page).getByRole('button', { name: 'Codex' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(option(page, 'Explain')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    await expect(askButton(page, 'plan')).toBeFocused();
    await expect(askButton(page, 'plan')).toHaveAttribute('aria-expanded', 'false');
    expect(texts(host)).toEqual([]);
    await page.keyboard.press('Enter');
    await option(page, 'Explain').click();
    await bar(page).getByRole('button', { name: 'Codex' }).click();
    await expect.poll(() => texts(host)).toEqual(['@Codex Explain this in plain words, in a short note in free space beside it']);
    expect(host.asked.map(run => run.agent)).toEqual(['Codex']);
  } finally { await host.stop(); }
});

test('clicking elsewhere closes the bar and sends nothing', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await option(page, 'Draw').click();
    await expect(bar(page)).toBeVisible();
    await page.mouse.click(900, 650);
    await expect(bar(page)).toHaveCount(0);
    expect(texts(host)).toEqual([]);
  } finally { await host.stop(); }
});

test('with no agent connected there is no button, and an object with nothing to act on has none either', async ({ page }) => {
  const none = await openBoard({ agents: [] });
  try {
    await ready(page, none.url);
    await node(page, 'plan').hover(); await node(page, 'plan').click();
    await expect(page.locator('.object-corner')).toHaveCount(0);
  } finally { await none.stop(); }
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await node(page, 'empty').hover();
    await expect(page.locator('.object-corner')).toHaveCount(0);
    await node(page, 'smile').hover();
    await askButton(page, 'smile').click();
    await expect(bar(page).getByRole('button')).toHaveText(['🎨Draw', '💡Explain']);
  } finally { await host.stop(); }
});

test('everyone sees what the agent is doing, and a reload keeps showing it', async ({ page, browser }) => {
  const host = await openBoard();
  const other = await (await browser.newContext()).newPage();
  try {
    await ready(page, host.url); await ready(other, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await option(page, 'Research').click();
    await bar(page).getByRole('button', { name: 'Codex' }).click();
    await expect(pill(other, 'plan')).toContainText(/Reading Our team/);
    await expect(pill(other, 'plan')).toContainText('Reading');
    await other.reload();
    await expect(pill(other, 'plan')).toContainText(/Reading Our team/);
    await other.mouse.move(5, 500);
    await expect(askButton(other, 'plan')).toHaveCount(0);
    expect(host.asked).toHaveLength(1);
    await host.release('@Codex Research this and add a note with what you find, in free space beside it');
    await expect(pill(other, 'plan')).toHaveCount(0);
    await expect(pill(page, 'plan')).toHaveCount(0);
  } finally { await other.close(); await host.stop(); }
});

test('a failed run says so in the corner, and clicking it opens the discussion and brings the button back', async ({ page }) => {
  const host = await openBoard({ agents: ['Codex'] });
  try {
    await ready(page, host.url);
    await node(page, 'plan').hover();
    await askButton(page, 'plan').click();
    await option(page, 'Explain').click();
    await host.release('@Codex Explain this in plain words, in a short note in free space beside it', { status: 'failed', code: 'runtime_error', explanation: 'Codex could not finish.' });
    await expect(pill(page, 'plan')).toContainText('Failed');
    await page.mouse.move(5, 500);
    await expect(pill(page, 'plan')).toContainText('Failed');
    await pill(page, 'plan').getByRole('button').click();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page)).toContainText('Codex could not finish.');
    await expect(pill(page, 'plan')).toHaveCount(0);
    await page.reload();
    await expect(pill(page, 'plan')).toHaveCount(0);
  } finally { await host.stop(); }
});

test('two people choosing at the same moment each get exactly one run', async ({ page, browser }) => {
  const host = await openBoard();
  const other = await (await browser.newContext()).newPage();
  try {
    await ready(page, host.url); await ready(other, host.url);
    const choose = async (p: Page, name: string, agent: string) => { await node(p, 'plan').hover(); await askButton(p, 'plan').click(); await option(p, name).click(); await bar(p).getByRole('button', { name: agent }).click(); };
    await Promise.all([choose(page, 'Draw', 'Claude Code'), choose(other, 'Explain', 'Codex')]);
    await expect.poll(() => texts(host).sort()).toEqual([
      '@Claude Code Draw a picture of this and add it in free space beside it', '@Codex Explain this in plain words, in a short note in free space beside it']);
    await page.waitForTimeout(1500);
    expect(host.asked.map(run => run.agent).sort()).toEqual(['Claude Code', 'Codex']);
  } finally { await other.close(); await host.stop(); }
});

test('undoing the message does not run it a second time, and a pasted copy shows no run', async ({ page }) => {
  const host = await openBoard({ agents: ['Codex'] });
  try {
    await ready(page, host.url);
    await node(page, 'plan').click();
    await askButton(page, 'plan').click();
    await option(page, 'Research').click();
    await expect(pill(page, 'plan')).toBeVisible();
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(page.locator('[role="status"]').filter({ hasText: /Reading|Researching|Starting/ })).toHaveCount(1);
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y');
    await page.waitForTimeout(1500);
    expect(host.asked).toHaveLength(1);
  } finally { await host.stop(); }
});

/** A box inside the visible page and clear of the top bar. */
async function onScreen(page: Page, locator: ReturnType<Page['locator']>) {
  const box = (await locator.boundingBox())!, view = page.viewportSize()!;
  const topBar = (await page.locator('.top-bar .island').first().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y).toBeGreaterThanOrEqual(topBar.y + topBar.height); expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  return box;
}
/** Objects out toward the top, left and right edges, away from the corner islands and the dock that float over the board. */
const edges = async (store: ProjectStore) => {
  await store.change({ id: 'edges', commands: [
    { type: 'create', object: { ...object('top'), content: { text: 'Top of the board' }, geometry: { x: 400, y: -600, width: 240, height: 120, rotation: 0 } } },
    { type: 'create', object: { ...object('left'), content: { text: 'Left of the board' }, geometry: { x: -1000, y: 250, width: 240, height: 120, rotation: 0 } } },
    { type: 'create', object: { ...object('right'), content: { text: 'Right of the board' }, geometry: { x: 1500, y: 250, width: 240, height: 120, rotation: 0 } } },
  ] });
};

for (const view of [{ width: 1100, height: 700 }, { width: 700, height: 520 }, { width: 390, height: 800 }]) {
  test(`the bar stays on screen, under the top bar, at ${view.width} px wide, near every edge`, async ({ page }) => {
    const host = await openBoard({ extra: edges });
    try {
      await page.setViewportSize(view);
      await ready(page, host.url);
      for (const id of ['top', 'left', 'right', 'plan']) {
        // The zoom controls can sit over an object's middle at this size, so point at its upper left.
        await node(page, id).hover({ position: { x: 14, y: 14 } });
        await askButton(page, id).click();
        await onScreen(page, bar(page));
        await option(page, 'Translate').click();
        await onScreen(page, bar(page));
        await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
        await expect(bar(page)).toHaveCount(0);
      }
    } finally { await host.stop(); }
  });
}

test('the bar and the button keep their size when the board zooms, and the bar follows its object', async ({ page }) => {
  const host = await openBoard();
  try {
    // The bar and the button animate, so a size read on the way is not the size they keep.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await ready(page, host.url);
    await node(page, 'plan').hover();
    const size = async () => ({ button: (await askButton(page, 'plan').boundingBox())!, bar: await bar(page).boundingBox() });
    await expect.poll(async () => Math.round((await askButton(page, 'plan').boundingBox())!.width)).toBe(26);
    await askButton(page, 'plan').click();
    await expect.poll(async () => Math.round((await bar(page).boundingBox())!.width)).toBe(350);
    const open = await size(), note = async () => (await node(page, 'plan').boundingBox())!;
    const noteBefore = await note();
    await page.mouse.move(900, 600); await page.mouse.wheel(0, 500);
    await expect.poll(async () => (await note()).width).toBeLessThan(noteBefore.width * 0.8);
    await expect.poll(async () => Math.abs((await askButton(page, 'plan').boundingBox())!.width - 26 * 1.18)).toBeLessThan(2);
    const after = await size();
    expect(Math.round(after.bar!.width)).toBe(350);
    expect(Math.round(open.bar!.height)).toBe(66);
    expect(Math.round(after.bar!.height)).toBe(66);
    const shape = await note();
    expect(Math.abs(after.bar!.x - (shape.x - 13))).toBeLessThan(40);
    await page.mouse.move(900, 600);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 500);
    await expect.poll(async () => (await note()).width).toBeLessThan(80);
    await node(page, 'plan').hover();
    // Whatever the zoom, 26 px, or 31 while the pointer is on it.
    await expect.poll(async () => [26, 31].includes(Math.round((await askButton(page, 'plan').boundingBox())!.width))).toBe(true);
  } finally { await host.stop(); }
});

test('the button leaves resizing, rotating, dragging, double-click editing and a multiple selection alone', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    const box = async () => (await node(page, 'plan').boundingBox())!;
    await node(page, 'plan').click();
    await expect(askButton(page, 'plan')).toBeVisible();
    // The corner handle under the button still resizes.
    const handle = node(page, 'plan').getByRole('button', { name: 'Resize left top' }), at = (await handle.boundingBox())!;
    const first = await box();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 + 30, at.y + at.height / 2 + 30, { steps: 8 }); await page.mouse.up();
    await expect.poll(async () => (await box()).width).toBeLessThan(first.width - 10);
    // Dragging by the body moves it, and the button comes along.
    const moved = await box();
    await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2); await page.mouse.down();
    await page.mouse.move(moved.x + moved.width / 2 + 60, moved.y + moved.height / 2 + 40, { steps: 8 }); await page.mouse.up();
    await expect.poll(async () => (await box()).x).toBeGreaterThan(moved.x + 40);
    // Rotating still works.
    const turn = (await node(page, 'plan').getByRole('button', { name: 'Rotate object' }).boundingBox())!;
    await page.mouse.move(turn.x + 14, turn.y + 14); await page.mouse.down(); await page.mouse.move(turn.x + 160, turn.y + 60, { steps: 8 }); await page.mouse.up();
    await expect.poll(async () => (await host.store.read().objects.find(o => o.id === 'plan')!.geometry.rotation)).not.toBe(0);
    // A rotated object keeps its button and bar.
    await expect(askButton(page, 'plan')).toBeVisible();
    await askButton(page, 'plan').click();
    await onScreen(page, bar(page));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // Double-click edits the text, and no button is drawn while typing.
    const now = await box();
    await page.mouse.dblclick(now.x + now.width / 2, now.y + now.height / 2);
    await expect(node(page, 'plan').getByRole('textbox')).toBeFocused();
    await expect(page.locator('.object-corner')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // A multiple selection shows none, even pointing at one of the objects.
    await node(page, 'plan').click(); await node(page, 'smile').click({ modifiers: ['Shift'] });
    await node(page, 'plan').hover();
    await expect(page.locator('.object-corner')).toHaveCount(0);
  } finally { await host.stop(); }
});

test('a small object keeps the button outside it, so the object can still be grabbed', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await page.mouse.move(900, 600);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 500);
    await expect.poll(async () => (await node(page, 'smile').boundingBox())!.width).toBeLessThan(56);
    await node(page, 'smile').hover();
    const note = (await node(page, 'smile').boundingBox())!, button = (await askButton(page, 'smile').boundingBox())!;
    expect(note.width).toBeLessThan(56);
    await expect(askButton(page, 'smile')).toHaveClass(/outward/);
    expect(button.x + button.width).toBeLessThanOrEqual(note.x + 1);
    expect(button.y + button.height).toBeLessThanOrEqual(note.y + 1);
  } finally { await host.stop(); }
});

test('an idle board makes no extra requests, and pointing across hundreds of objects redraws only the one pointed at', async ({ page }) => {
  const host = await openBoard({ extra: async store => {
    await store.change({ id: 'crowd', commands: Array.from({ length: 300 }, (_, i) => ({ type: 'create' as const, object: { ...object(`n${i}`), content: { text: `Crowd note number ${i} with enough words` }, geometry: { x: (i % 20) * 260, y: 700 + Math.floor(i / 20) * 200, width: 240, height: 160, rotation: 0 } } })) });
  } });
  try {
    await ready(page, host.url);
    const urls: string[] = [];
    page.on('request', request => urls.push(new URL(request.url()).pathname));
    await page.evaluate(() => {
      const touched = new Set<string>();
      (window as unknown as { touched: Set<string> }).touched = touched;
      new MutationObserver(records => { for (const record of records) { const id = (record.target as Element).closest('.react-flow__node')?.getAttribute('data-id'); if (id) touched.add(id); } })
        .observe(document.querySelector('.react-flow__nodes')!, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const swept = new Set<string>();
    for (let x = 60; x < 1000; x += 40) for (let y = 120; y < 600; y += 80) {
      await page.mouse.move(x, y);
      const id = await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest('.react-flow__node')?.getAttribute('data-id') ?? '', [x, y]);
      if (id) swept.add(id);
      expect(await page.locator('.object-corner').count()).toBeLessThanOrEqual(1);
    }
    await page.mouse.move(5, 650);
    await page.waitForTimeout(2500);
    expect(swept.size).toBeGreaterThan(20);
    const touched = await page.evaluate(() => [...(window as unknown as { touched: Set<string> }).touched]);
    expect(touched.filter(id => !swept.has(id))).toEqual([]);
    // Only the polls every board makes: pointing at objects and a quiet board add no request, and progress is never polled.
    expect([...new Set(urls)].filter(path => path !== '/api/board' && path !== '/api/host' && path !== '/api/debates')).toEqual([]);
  } finally { await host.stop(); }
});

test('a section, an object inside it, and a link card each offer what fits them', async ({ page }) => {
  const host = await openBoard({ extra: async store => {
    await store.change({ id: 'more', commands: [
      { type: 'create', object: { ...object('sec', 'section'), content: { text: 'Launch' }, geometry: { x: 1000, y: 100, width: 520, height: 360, rotation: 0 } } },
      { type: 'create', object: { ...object('kid'), content: { text: 'Inside the section' }, parent: 'sec', geometry: { x: 40, y: 80, width: 200, height: 120, rotation: 0 } } },
      { type: 'create', object: { ...object('page', 'link'), content: { text: 'Pricing page', url: 'https://example.org/pricing', preview: { status: 'unavailable', site: 'example.org' } }, geometry: { x: 1000, y: 520, width: 300, height: 200, rotation: 0 } } },
    ] });
  } });
  try {
    await ready(page, host.url);
    for (const [id, names] of [['sec', ['🔍Research', '💡Explain']], ['kid', ['🔍Research', '🎨Draw', '🌐Translate', '💡Explain']], ['page', ['🔍Research', '💡Explain']]] as const) {
      await node(page, id).hover({ position: { x: 20, y: 20 } });
      await askButton(page, id).click();
      await expect(bar(page).getByRole('button')).toHaveText(names);
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    }
  } finally { await host.stop(); }
});

test('on a tablet, tapping an object shows the button, and the bar works by touch', async ({ browser }) => {
  const host = await openBoard();
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } })).newPage();
  try {
    await ready(page, host.url);
    await expect(page.locator('.phone-bar')).toHaveCount(0);
    await node(page, 'plan').tap({ position: { x: 100, y: 60 } });
    await expect(askButton(page, 'plan')).toBeVisible();
    await askButton(page, 'plan').tap();
    await option(page, 'Explain').tap();
    await bar(page).getByRole('button', { name: 'Codex' }).tap();
    await expect.poll(() => texts(host)).toEqual(['@Codex Explain this in plain words, in a short note in free space beside it']);
    await expect(pill(page, 'plan')).toBeVisible();
  } finally { await page.context().close(); await host.stop(); }
});

test('on a phone the bar asks an agent about the tapped object, and the board shows it at work', async ({ browser }) => {
  const host = await openBoard();
  const page = await openPhone(browser, host.url), tools = page.getByRole('toolbar'), choices = page.locator('.phone-tray');
  try {
    await node(page, 'plan').tap({ position: { x: 60, y: 40 } });
    await rested(page);
    await expect(askButton(page, 'plan')).toHaveCount(0);
    await tools.getByRole('button', { name: 'Ask', exact: true }).tap();
    await expect(choices.getByRole('button', { name: 'Claude Code' })).toHaveAttribute('aria-pressed', 'true');
    await choices.getByRole('button', { name: 'Codex' }).tap();
    await choices.getByRole('button', { name: 'Explain' }).tap();
    await expect.poll(() => texts(host)).toEqual(['@Codex Explain this in plain words, in a short note in free space beside it']);
    await expect(pill(page, 'plan')).toBeVisible();
    await expect(choices).toHaveCount(0);
  } finally { await page.context().close(); await host.stop(); }
});

test('on a phone Translate asks for the language before it asks the agent', async ({ browser }) => {
  const host = await openBoard({ agents: ['Codex'] });
  const page = await openPhone(browser, host.url), tools = page.getByRole('toolbar'), choices = page.locator('.phone-tray');
  try {
    await node(page, 'plan').tap({ position: { x: 60, y: 40 } });
    await rested(page);
    await tools.getByRole('button', { name: 'Ask', exact: true }).tap();
    await choices.getByRole('button', { name: 'Translate' }).tap();
    expect(texts(host)).toEqual([]);
    await choices.getByRole('button', { name: 'Spanish' }).tap();
    await expect.poll(() => texts(host)).toEqual(['@Codex Translate this to Spanish and add it as a note in free space beside it']);
  } finally { await page.context().close(); await host.stop(); }
});

test('with reduced motion the bar and the button appear without animation, in light and dark', async ({ browser }) => {
  const host = await openBoard();
  try {
    for (const colorScheme of ['light', 'dark'] as const) {
      const page = await (await browser.newContext({ reducedMotion: 'reduce', colorScheme })).newPage();
      await ready(page, host.url);
      await node(page, 'plan').hover();
      await expect(askButton(page, 'plan')).toHaveCSS('animation-name', 'none');
      await askButton(page, 'plan').click();
      await expect(bar(page)).toHaveCSS('animation-name', 'none');
      await expect(bar(page)).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(34, 36, 43)');
      await page.close();
    }
  } finally { await host.stop(); }
});

test('no button appears while the pen or hand tool is in use', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await node(page, 'plan').click();
    await page.keyboard.press('p');
    // The pen draws over objects, so they take no part in what the pointer does.
    await expect(node(page, 'plan')).toHaveCSS('pointer-events', 'none');
    await node(page, 'plan').hover({ force: true });
    await expect(page.locator('.object-corner')).toHaveCount(0);
  } finally { await host.stop(); }
});
