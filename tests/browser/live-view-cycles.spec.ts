import { expect, test } from './fixtures';
import type { CDPSession, Page } from '@playwright/test';
import { cleanup, project } from '../helpers';
import { saved } from './canvas';
import { startSharedHost } from './shared-host';

// A stand-in for a provider's page and for an HTML card: each keeps a timer, a window listener and a canvas painting, as a real one does.
const livePage = '<input aria-label="Note"><canvas width="80" height="45"></canvas><script>addEventListener("message", () => {}); setInterval(() => {}, 100);' +
  'const ctx = document.querySelector("canvas").getContext("2d"); (function tick(t) { ctx.clearRect(0, 0, 80, 45); ctx.fillRect(t / 10 % 80, 10, 8, 8); requestAnimationFrame(tick) })(0)</script>';
const app = Buffer.from(`<!doctype html><title>Clock</title>${livePage}`);

/** What the page still holds once it has collected garbage: closed frames, listeners and nodes that were never let go show up here. */
async function holdings(page: Page, cdp: CDPSession) {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(300);
  await cdp.send('HeapProfiler.collectGarbage');
  const { documents, nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
  return { documents, nodes, jsEventListeners };
}

test('opening and closing live views and running and stopping an HTML card again and again leaves no frames, listeners or nodes behind', async ({ page }) => {
  const folder = await project('Live view cycles '), host = await startSharedHost(folder, { lookup: async () => [], isBlocked: () => true });
  await page.context().route(url => ['www.youtube.com', 'player.vimeo.com', 'embed.figma.com'].includes(url.hostname),
    route => route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: livePage }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    const link = (id: string, url: string, x: number) => ({ type: 'create', object: {
      id, type: 'link', content: { url, text: id, preview: { status: 'unavailable', site: new URL(url).hostname } },
      geometry: { x, y: 100, width: 332, height: 254, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } });
    const added = await page.request.post(`${host.url}api/commands`, { headers: host.headers, data: { id: 'seed-cycles', commands: [
      link('tube', 'https://youtu.be/Z2d9kRYwPqQ', 100), link('film', 'https://vimeo.com/76979871', 480), link('plan', 'https://www.figma.com/design/abc123/Plan', 860)] } });
    expect(added.ok()).toBe(true);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'clock.html', mimeType: 'text/html', buffer: app });
    await expect(page.getByText('clock.html', { exact: true })).toBeVisible();
    await saved(page); await page.reload(); await saved(page);

    const cdp = await page.context().newCDPSession(page);
    const open = page.locator('.link-open-live, .youtube-play'), live = page.locator('.link-live-embed iframe'), run = page.getByRole('button', { name: 'Run', exact: true });
    await expect(open).toHaveCount(3); await expect(run).toHaveCount(1);
    async function cycle() {
      await open.evaluateAll(buttons => buttons.forEach(button => (button as HTMLElement).click()));
      await run.click();
      await expect(live).toHaveCount(3);
      await Promise.all([0, 1, 2].map(n => page.frameLocator('.link-live-embed iframe').nth(n).locator('canvas').waitFor()));
      await page.frameLocator('iframe[sandbox="allow-scripts allow-forms"]').locator('canvas').waitFor();
      await page.getByRole('button', { name: 'Close live view' }).evaluateAll(buttons => buttons.forEach(button => (button as HTMLElement).click()));
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(live).toHaveCount(0);
      await expect(page.locator('iframe[sandbox="allow-scripts allow-forms"]')).toHaveCount(0);
    }
    // The first cycles fill what the page keeps on purpose, such as styles and fonts; after them every cycle must end as the last did.
    for (let i = 0; i < 2; i++) await cycle();
    const settled = await holdings(page, cdp);
    for (let i = 0; i < 8; i++) await cycle();
    const after = await holdings(page, cdp);
    expect({ documents: after.documents, jsEventListeners: after.jsEventListeners }).toEqual({ documents: settled.documents, jsEventListeners: settled.jsEventListeners });
    // A toast or tooltip may be on screen at the moment of reading; a closed view that stays would add dozens.
    expect(after.nodes - settled.nodes).toBeLessThan(10);
  } finally { await host.stop(); await cleanup(folder); }
});
