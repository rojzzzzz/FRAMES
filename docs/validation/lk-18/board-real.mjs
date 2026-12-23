// Does a press on the board's live card start the real video? Headed browser, throwaway profile, signed out, nothing is answered for the providers.
// node docs/validation/lk-18/board-real.mjs [--channel chrome|msedge] [--out file.json]   (run from a checkout after npm run build)
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../../dist/server/host.js';

const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const VIDEOS = [['vimeo', 'https://vimeo.com/1084537'], ['youtube', 'https://www.youtube.com/watch?v=aqz-KE-bpKQ']];
const project = await mkdtemp(join(tmpdir(), 'frames-lk18-real-'));
let host, browser;
const report = [];
try {
  host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel'), headless: false });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(host.url); await page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  const commands = VIDEOS.map(([id, url], i) => ({ type: 'create', object: { id, type: 'link', content: { url, text: id, preview: { status: 'unavailable', site: new URL(url).hostname } },
    geometry: { x: 100 + i * 500, y: 100, width: 332, height: 254, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } }));
  if (!(await page.request.post(`${host.url}api/commands`, { data: { id: 'seed-lk18-real', commands } })).ok()) throw new Error('seed');
  await page.reload(); await page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  const node = id => page.locator(`.react-flow__node[data-id="${id}"]`);
  const cdp = await context.newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  const click = async (x, y) => { await send('mouseMoved', x - 15, y - 10); await send('mouseMoved', x, y); await page.waitForTimeout(300); await send('mousePressed', x, y); await page.waitForTimeout(80); await send('mouseReleased', x, y); };
  for (const [id] of VIDEOS) {
    await node(id).getByRole('button', { name: /Open live|Play on the board/ }).click();
    await page.waitForSelector(`.react-flow__node[data-id="${id}"] iframe`); await page.waitForTimeout(9000);
  }
  await page.getByRole('button', { name: 'Fit board' }).click(); await page.waitForTimeout(1200);
  const read = async id => {
    const frame = await (await node(id).locator('iframe').elementHandle()).contentFrame();
    return frame.evaluate(() => { const v = document.querySelector('video'); return { paused: v?.paused, seconds: v ? Math.round(v.currentTime * 10) / 10 : null, text: document.body?.innerText.trim().replace(/\s+/g, ' ').slice(0, 50) }; }).catch(() => ({ unreadable: true }));
  };
  for (const [id] of VIDEOS) {
    const cover = node(id).locator('.link-live-cover');
    if (await cover.count()) { const c = await cover.boundingBox(); await click(c.x + c.width / 2, c.y + c.height / 2); await page.waitForTimeout(800); }
    const before = await read(id), box = await node(id).locator('iframe').boundingBox();
    await click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(5000);
    const after = await read(id);
    const changed = before.paused !== after.paused; report.push({ id, before, after, changed });
    console.log(id.padEnd(8), changed ? 'press reached the video' : 'NO CHANGE', 'before', JSON.stringify(before), 'after', JSON.stringify(after));
  }
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ browser: browser.version(), channel: argument('--channel') ?? 'chromium', report }, null, 1));
} finally { await browser?.close(); await host?.stop?.(); await rm(project, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
