import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import { hostHeaders, cleanup, object, project } from '../helpers';
import { node } from './canvas';
import { boardWithProviders, link, open } from './live-embed';

type Run = { read: (...ids: string[]) => Promise<unknown>; end: (outcome: AgentOutcome) => void };

/** A host with fake agents whose tool calls the test makes itself, and a board of two notes and a sticker. */
async function openBoard(agents = ['Claude Code', 'Codex']) {
  const folder = await project('Agent badge ');
  const store = await ProjectStore.open(folder);
  const runs = new Map<string, Run>();
  const fake = (name: string): AgentAdapter => ({ async open() { return { async run(_payload, { call }) {
    return new Promise<AgentOutcome>(end => runs.set(name, { read: (...ids) => call('read_objects', { ids }), end }));
  } }; } });
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents(Object.fromEntries(agents.map(name => [name, fake(name)]))));
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: { ...object('plan'), content: { text: 'Plan' }, geometry: { x: 200, y: 200, width: 260, height: 180, rotation: 0 } } },
    { type: 'create', object: { ...object('budget'), content: { text: 'Budget' }, geometry: { x: 560, y: 200, width: 260, height: 180, rotation: 0 } } },
    { type: 'create', object: { ...object('smile', 'sticker'), content: { text: '🚀' }, geometry: { x: 400, y: 480, width: 96, height: 96, rotation: 0 } } },
  ] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  /** Mentions the agent on the plan and waits for its run to start. */
  async function mention(agent: string, words = 'check the plan') {
    runs.delete(agent);
    const id = `ask-${store.revision}`, mentioned = Object.values(store.read().participants).find(actor => actor.name === agent)!.id;
    const response = await fetch(url + 'api/commands', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify({ id: 'save-' + id, commands: [
      { type: 'discuss', discussion: { id: 'thread-' + id, objectId: 'plan', message: { id, text: `@${agent} ${words}`, mentions: [mentioned], selection: [] } } }] }) });
    expect(response.status).toBe(200);
    await expect.poll(() => runs.has(agent)).toBe(true);
    return runs.get(agent)!;
  }
  return { browserUrl: server.browserUrl(url), url, mention, stop: async () => { for (const run of runs.values()) run.end({ status: 'completed', explanation: 'Done.' }); server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); } };
}
async function ready(page: Page, url: string) {
  await page.goto(url);
  await expect(node(page, 'plan')).toBeVisible();
  await expect.poll(async () => { const style = () => page.locator('.react-flow__viewport').getAttribute('style'); const first = await style(); await page.waitForTimeout(150); return first === await style(); }).toBe(true);
}
const badge = (within: Page | Locator, agent = 'Claude Code') => within.getByRole('img', { name: `${agent} is working on this`, exact: true });
const middle = async (locator: Locator) => { const box = (await locator.boundingBox())!; return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, ...box }; };
const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

test('the badge follows the agent from object to object in every browser and goes when the run ends', async ({ page, browser }) => {
  const host = await openBoard();
  const other = await (await browser.newContext()).newPage();
  try {
    await ready(page, host.browserUrl);
    await ready(other, host.browserUrl);
    const run = await host.mention('Claude Code');
    for (const id of ['plan', 'budget', 'smile']) {
      await run.read(id);
      for (const browser of [page, other]) {
        await expect(badge(node(browser, id))).toBeVisible();
        await expect(badge(browser)).toHaveCount(1);
      }
    }
    await run.read('plan', 'budget');
    for (const browser of [page, other]) await expect(badge(browser)).toHaveCount(0);
    await run.read('budget');
    await expect(badge(other)).toHaveCount(1);
    run.end({ status: 'failed', code: 'runtime_error', explanation: 'No.' });
    for (const browser of [page, other]) await expect(badge(browser)).toHaveCount(0);
  } finally { await other.context().close(); await host.stop(); }
});

test('the badge sits on the bottom right corner, clear of the other corner controls, and takes no click', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.browserUrl);
    const run = await host.mention('Claude Code');
    await run.read('budget');
    const mark = badge(node(page, 'budget'));
    await expect(mark).toBeVisible();
    await page.waitForTimeout(400);
    const at = await middle(mark), shape = await middle(node(page, 'budget'));
    expect(Math.abs(at.cx - (shape.x + shape.width))).toBeLessThan(2);
    expect(Math.abs(at.cy - (shape.y + shape.height))).toBeLessThan(2);
    expect([Math.round(at.width), Math.round(at.height)]).toEqual([24, 24]);
    // What the pointer meets where the badge is drawn is never the badge, and the ⚡ button stays clear of it.
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.agent-badges'), { x: at.cx, y: at.cy })).toBe(false);
    await page.mouse.click(at.cx - 6, at.cy - 6);
    await expect(node(page, 'budget')).toHaveClass(/selected/);
    // The handle is drawn as an 8 px square in the middle of its 24 px box; the badge steps out past it.
    const resize = page.getByRole('button', { name: 'Resize right bottom' });
    await expect(resize).toBeVisible();
    await expect.poll(async () => {
      const handle = await middle(resize), side = handle.width / 3;
      return apart((await mark.boundingBox())!, { x: handle.cx - side / 2, y: handle.cy - side / 2, width: side, height: side });
    }).toBe(true);
    expect(apart((await mark.boundingBox())!, (await node(page, 'budget').getByRole('button', { name: 'Ask an agent', exact: true }).boundingBox())!)).toBe(true);
  } finally { await host.stop(); }
});

test('two agents on one object show side by side, and the badge does not hop with reduced motion', async ({ page }) => {
  const host = await openBoard();
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await ready(page, host.browserUrl);
    const claude = await host.mention('Claude Code'), codex = await host.mention('Codex');
    await claude.read('budget');
    await codex.read('budget');
    await expect(badge(node(page, 'budget'))).toBeVisible();
    await expect(badge(node(page, 'budget'), 'Codex')).toBeVisible();
    const [first, second] = [await middle(badge(page)), await middle(badge(page, 'Codex'))];
    expect(Math.abs(first.cy - second.cy)).toBeLessThan(2);
    expect(Math.abs(first.cx - second.cx)).toBeGreaterThanOrEqual(16);
    await expect(badge(page)).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(badge(page)).toHaveCSS('animation-name', 'agent-badge-hop');
  } finally { await host.stop(); }
});

test('the badge shows beside what a ⚡ button run says in the top corner, working or failed', async ({ page }) => {
  const host = await openBoard(['Claude Code']);
  try {
    await ready(page, host.browserUrl);
    const fromButton = await host.mention('Claude Code', 'Explain this in plain words, in a short note in free space beside it');
    const pill = node(page, 'plan').getByRole('status');
    await expect(pill).toBeVisible();
    await fromButton.read('plan');
    await expect(badge(node(page, 'plan'))).toBeVisible();
    fromButton.end({ status: 'failed', code: 'runtime_error', explanation: 'No.' });
    await expect(pill).toContainText('Failed');
    await expect(badge(page)).toHaveCount(0);
    const next = await host.mention('Claude Code');
    await next.read('plan');
    await expect(badge(node(page, 'plan'))).toBeVisible();
    await expect(pill).toContainText('Failed');
  } finally { await host.stop(); }
});

test('on a live card the badge stays outside the card, so it hides no part of the page and nothing of the card hides it', async ({ page }) => {
  // Five cards behind it put the live card's level above the badge's own.
  const spare = [0, 1, 2, 3, 4].map(i => ({ type: 'create', object: { ...object('spare' + i), geometry: { x: 900, y: i * 140, width: 100, height: 100, rotation: 0 } } }));
  const board = await boardWithProviders(page, [...spare, link('film', 'https://vimeo.com/76979871', 100)]);
  try {
    await open(page, 'film');
    // Deselected, the card's badge sits on its corner, half over the card's face.
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 500 } });
    await expect(node(page, 'film')).not.toHaveClass(/selected/);
    const me = (await (await page.request.get(board.host.url + 'api/me', { headers: hostHeaders(board.host.browserUrl) })).json() as { id: string }).id;
    // What the host's poll says while an agent works on the card.
    await page.route('**/api/board?*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'x-frames-agents': encodeURIComponent(JSON.stringify({ agents: [], badges: [{ agent: me, object: 'film' }] })) } });
    });
    const mark = node(page, 'film').locator('.agent-badges');
    await expect(mark).toBeVisible();
    await expect.poll(async () => apart((await mark.boundingBox())!, (await node(page, 'film').boundingBox())!)).toBe(true);
    // The badge takes no pointer, so it is given one for this look at what is on top.
    await page.addStyleTag({ content: '.agent-badges, .agent-badges * { pointer-events: auto !important; }' });
    const { cx, cy } = await middle(mark);
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.agent-badges'), { x: cx, y: cy })).toBe(true);
  } finally { await board.finish(); }
});
