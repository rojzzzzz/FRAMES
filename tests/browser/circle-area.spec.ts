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
