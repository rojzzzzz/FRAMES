import { once } from 'node:events';
import { expect, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import { callAgentTool } from '../../src/server/agent';
import { cleanup, object, project } from '../helpers';
import { node } from './canvas';

for (const width of [1440, 800, 500]) for (const colorScheme of ['light', 'dark'] as const) for (const reducedMotion of ['no-preference', 'reduce'] as const) {
test(`an agent reply links to a board object by chip (${width}, ${colorScheme}, ${reducedMotion})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ colorScheme, reducedMotion });
  const folder = await project('Object links '), store = await ProjectStore.open(folder);
  const agent: AgentAdapter = { async open() { return { async run() {
    return { status: 'completed', explanation: 'See [Launch plan](frames:object-plan). ` [example](frames:object-plan) ` and [missing](frames:gone).' };
  } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: agent }));
  try {
    await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('object-plan'), content: { text: 'Launch plan' } } },
      { type: 'create', object: { ...object('other'), geometry: { x: 1800, y: 100, width: 240, height: 180, rotation: 0 } } }] });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const field = panel.getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Cod'); await panel.getByRole('option', { name: 'Codex' }).click();
    await field.pressSequentially(' show the plan'); await field.press('Enter');
    const chip = panel.getByRole('button', { name: 'Launch plan', exact: true });
    await expect(chip).toBeVisible();
    await expect(panel.getByRole('button', { name: 'example', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'missing', exact: true })).toBeDisabled();
    await chip.hover();
    const animation = reducedMotion === 'reduce' ? 'none' : 'object-link-pulse';
    await expect(node(page, 'object-plan')).toHaveCSS('outline-style', 'solid');
    await expect(node(page, 'object-plan')).toHaveCSS('animation-name', animation);
    await page.mouse.move(10, 10);
    await expect(node(page, 'object-plan')).toHaveCSS('animation-name', 'none');
    await chip.focus();
    await expect(node(page, 'object-plan')).toHaveCSS('outline-width', '3px');
    const viewport = page.locator('.react-flow__viewport');
    const before = await viewport.getAttribute('style');
    await chip.press('Enter');
    await expect.poll(() => viewport.getAttribute('style')).not.toBe(before);
    await expect(node(page, 'object-plan')).toBeInViewport();
    await expect.poll(() => node(page, 'object-plan').evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await expect(node(page, 'object-plan')).toHaveCSS('animation-name', animation);
    if (reducedMotion === 'reduce') {
      const after = await viewport.getAttribute('style');
      await page.waitForTimeout(80);
      expect(await viewport.getAttribute('style')).toBe(after);
    }
    if (width < 1000) return;
    await chip.click();
    await page.screenshot({ path: `.scratch/ix-${colorScheme}-${reducedMotion}.png` });
    const removed = await callAgentTool(store, 'Codex', { requestId: 'delete-target', tool: 'update_objects', arguments: {
      basedOn: store.revision, objects: [], remove: ['object-plan'],
    } });
    expect(removed.status).toBe(200);
    await expect(chip).toBeDisabled();
    await expect(node(page, 'object-plan')).toHaveCount(0);
    const deletedView = await viewport.getAttribute('style');
    await chip.dispatchEvent('click');
    expect(await viewport.getAttribute('style')).toBe(deletedView);
  } finally {
    const closed = server.listening ? once(server, 'close') : Promise.resolve();
    server.close(); server.closeAllConnections(); await closed; await server.idleAgentTasks(); await store.idle(); await cleanup(folder);
  }
});
}
