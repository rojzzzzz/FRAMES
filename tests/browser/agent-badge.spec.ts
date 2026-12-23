import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import { cleanup, object, project } from '../helpers';
import { node } from './canvas';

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
  async function mention(agent: string) {
    const id = `ask-${store.revision}`, mentioned = Object.values(store.read().participants).find(actor => actor.name === agent)!.id;
    const response = await fetch(url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify({ id: 'save-' + id, commands: [
      { type: 'discuss', discussion: { id: 'thread-' + id, objectId: 'plan', message: { id, text: `@${agent} check the plan`, mentions: [mentioned], selection: [] } } }] }) });
    expect(response.status).toBe(200);
    await expect.poll(() => runs.has(agent)).toBe(true);
    return runs.get(agent)!;
  }
  return { url, mention, stop: async () => { for (const run of runs.values()) run.end({ status: 'completed', explanation: 'Done.' }); server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); } };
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
    await ready(page, host.url);
    await ready(other, host.url);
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
    await ready(page, host.url);
    const run = await host.mention('Claude Code');
    await run.read('budget');
    const mark = badge(node(page, 'budget'));
    await expect(mark).toBeVisible();
    await page.waitForTimeout(400);
    const at = await middle(mark), shape = await middle(node(page, 'budget'));
    expect(Math.abs(at.cx - (shape.x + shape.width))).toBeLessThan(2);
    expect(Math.abs(at.cy - (shape.y + shape.height))).toBeLessThan(2);
    expect([Math.round(at.width), Math.round(at.height)]).toEqual([24, 24]);
    // The click goes to what is under the badge, and the ⚡ button and the discussion counter stay clear of it.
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
    await ready(page, host.url);
    const claude = await host.mention('Claude Code'), codex = await host.mention('Codex');
    await claude.read('budget');
    await codex.read('budget');
    await expect(badge(node(page, 'budget'))).toBeVisible();
    await expect(badge(node(page, 'budget'), 'Codex')).toBeVisible();
    expect(apart((await badge(page).boundingBox())!, (await badge(page, 'Codex').boundingBox())!) || Math.abs((await middle(badge(page))).cx - (await middle(badge(page, 'Codex'))).cx) >= 16).toBe(true);
    await expect(badge(page)).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(badge(page)).toHaveCSS('animation-name', 'agent-badge-hop');
  } finally { await host.stop(); }
});
