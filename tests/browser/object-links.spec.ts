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
    return { status: 'completed', explanation: 'See [Launch plan](frames:object-plan) and [The headline](frames:other). ` [example](frames:object-plan) ` and [missing](frames:gone).'
      + (width === 500 ? ' [Quarterly reports and planning notes for customer operations and the partner launch sequence](frames:other).' : '') };
  } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: agent }));
  try {
    await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('object-plan'), content: { text: 'Launch plan' } } },
      { type: 'create', object: { ...object('other', 'shape'), geometry: { x: 1800, y: 100, width: 240, height: 180, rotation: 0 } } }] });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const field = panel.getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Cod'); await panel.getByRole('option', { name: 'Codex' }).click();
    await field.pressSequentially(' show the plan'); await field.press('Enter');
    const chip = panel.getByRole('button', { name: 'Launch plan', exact: true });
    await expect(chip).toBeVisible();
    const headline = panel.getByRole('button', { name: 'The headline', exact: true });
    await expect(chip.locator('svg rect')).toHaveAttribute('fill', 'currentColor');
    await expect(headline.locator('svg rect')).toHaveAttribute('fill', 'none');
    await expect(headline.locator('svg rect')).toHaveAttribute('stroke', 'currentColor');
    await expect(chip).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(235, 228, 255)' : 'rgb(53, 44, 80)');
    await expect(chip).toHaveCSS('white-space', 'nowrap');
    await expect(chip).toHaveCSS('height', '22px');
    await expect(chip).toHaveCSS('padding-inline', '8px');
    await expect(chip).toHaveCSS('column-gap', '5px');
    await expect(panel.locator('.discussion-task'))
      .toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(34, 36, 43)');
    await expect(panel.getByRole('button', { name: 'example', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'missing', exact: true })).toBeDisabled();
    if (width === 500) {
      await expect(panel.getByRole('button', {
        name: 'Quarterly reports and planning notes for customer operations and the partner launch sequence', exact: true,
      })).toBeVisible();
      await expect.poll(() => panel.locator('.discussion-messages').evaluate(element =>
        element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    }
    const pulse = node(page, 'object-plan').locator('.object-link-target');
    const animation = reducedMotion === 'reduce' ? 'none' : 'object-link-pulse';
    await chip.hover();
    await expect(pulse).toHaveCSS('animation-name', animation);
    if (reducedMotion === 'no-preference') {
      await expect(pulse).toHaveCSS('animation-duration', '1.1s');
      await expect(pulse).toHaveCSS('animation-iteration-count', '2');
    } else {
      await expect(pulse).toHaveCSS('border-top-style', 'solid');
    }
    await expect(pulse).toHaveCount(0, { timeout: 3000 });
    await expect(chip.locator(':scope:hover')).toHaveCount(1);
    await page.mouse.move(10, 10);
    await chip.hover();
    await expect(pulse).toHaveCSS('animation-name', animation);
    await page.mouse.move(10, 10);
    await expect(pulse).toHaveCount(0, { timeout: 3000 });
    await chip.focus();
    await expect(pulse).toHaveCSS('animation-name', animation);
    const viewport = page.locator('.react-flow__viewport');
    const before = await viewport.getAttribute('style');
    await chip.press('Enter');
    if (reducedMotion === 'no-preference') {
      await expect(pulse).toHaveCount(0, { timeout: 250 });
    }
    await expect.poll(() => viewport.getAttribute('style')).not.toBe(before);
    await expect(node(page, 'object-plan')).toBeInViewport();
    await expect.poll(() => node(page, 'object-plan').evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await expect(pulse).toHaveCSS('animation-name', animation);
    if (reducedMotion === 'reduce') {
      const after = await viewport.getAttribute('style');
      await page.waitForTimeout(80);
      expect(await viewport.getAttribute('style')).toBe(after);
    }
    const canvas = await page.getByRole('region', { name: 'Board canvas' }).boundingBox();
    const target = node(page, 'object-plan');
    await expect.poll(async () => {
      const object = await target.boundingBox();
      const discussion = await panel.isVisible() ? await panel.boundingBox() : null;
      if (!canvas || !object) return Infinity;
      const right = discussion?.x ?? canvas.x + canvas.width;
      return Math.abs(object.x + object.width / 2 - (canvas.x + right) / 2);
    }).toBeLessThan(3);
    await expect(target.locator('.is-selected')).toHaveCount(0);
    if (width < 1000) return;
    if (reducedMotion === 'no-preference') {
      await chip.click();
      await headline.hover();
      await expect(pulse).toHaveCount(1);
    }
    const removed = await callAgentTool(store, 'Codex', { requestId: 'delete-target', tool: 'update_objects', arguments: {
      basedOn: store.revision, objects: [], remove: ['object-plan'],
    } });
    expect(removed.status).toBe(200);
    await expect(chip).toBeDisabled();
    await expect(chip.locator('svg')).toHaveCount(0);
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
