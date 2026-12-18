// Run from the checkout after npm run build. See lk-15.md. The LK-08 board: 120 video links, previews only, wheel pan.
// node docs/measurements/lk-15.mjs [--rounds 4] [--variants before,after,no cloud] [--trace] [--zoom 1] [--channel msedge] [--headed] [--out file.json]
// Each variant is a stylesheet applied in place, so every variant alternates in one browser on one board.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';
import { median, pan, zoom } from './lk-bench.mjs';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const rounds = Number(argument('--rounds') ?? 4), trace = process.argv.includes('--trace'), level = Number(argument('--zoom') ?? 0);
// LK-15 lets the layers of a moving board share one box across the board. This stylesheet undoes it in place, so before and after alternate in one browser on one board.
const FIX_OFF = '[data-spans-links] .react-flow__viewport::before { content: none !important }';
// Candidate costs, each removed in place from the build without the fix: what the pan costs without it shows what the card parts add.
const CANDIDATES = {
  'no cloud filter': '.link-cloud g { filter: none !important }',
  'no cloud gradient': '.link-cloud g { fill: #fff !important }',
  'no cloud': '.link-cloud { display: none !important }',
  'no face shadow': '.link-face { box-shadow: none !important }',
  'no ground': '.link-ground { display: none !important }',
  'no will-change': '[data-moving-links] .react-flow__viewport { will-change: auto !important }',
  'no dotted background': '.react-flow__background { display: none !important }',
  'no connector handles': '.react-flow__handle { display: none !important }',
  'no rotate transform': '.canvas-object { transform: none !important }',
  'no card content': '.link-card > * { display: none !important }',
  'no nodes': '.react-flow__node { display: none !important }',
};
const BOX = (from, size) => `[data-spans-links] .react-flow__viewport::before { content: "" !important; left: ${from}px !important; top: ${from}px !important; width: ${size}px !important; height: ${size}px !important }`;
export const VARIANTS = {
  // The same box, far past the board: zooming was slow with it.
  'box 100000': BOX(-50000, 100000), 'box 24000000': BOX(-12000000, 24000000), before: FIX_OFF, after: '', ...Object.fromEntries(Object.entries(CANDIDATES).map(([name, css]) => [name, FIX_OFF + css])) };
const wanted = argument('--variants')?.split(',') ?? ['before', 'after'];

const project = await mkdtemp(join(tmpdir(), 'frames-lk15-'));
let host, browser;
try {
  host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel'), headless: !process.argv.includes('--headed') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  await page.goto(host.url); await saved();
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
  const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i,
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) } }) });
  if (response.status !== 200) throw Error(await response.text());
  await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
  async function fresh() {
    await page.reload(); await saved();
    await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120);
    await page.waitForFunction(() => { const transform = document.querySelector('.react-flow__viewport').style.transform; return new Promise(resolve => setTimeout(() => resolve(transform === document.querySelector('.react-flow__viewport').style.transform), 300)); });
    // Zoom level 1 is zoomed in on the first cards; 0 is the fitted board.
    if (level) await page.evaluate(() => { const pane = document.querySelector('.react-flow__pane'); for (let i = 0; i < 40; i++) pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -30, clientX: 200, clientY: 150 })); });
    await page.waitForTimeout(300);
  }
  // Main-thread self time by event name, from a Chromium trace of one pan.
  async function traced(run) {
    await browser.startTracing(page, { categories: ['devtools.timeline'] });
    const fps = await run();
    const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
    const pid = events.find(e => e.name === 'thread_name' && e.args.name === 'CrRendererMain' && events.some(x => x.pid === e.pid && x.tid === e.tid && x.name === 'FunctionCall' || x.name === 'RunTask' && x.pid === e.pid && x.tid === e.tid))?.pid;
    const main = events.filter(e => e.ph === 'X' && e.pid === pid && events.some(t => t.name === 'thread_name' && t.pid === pid && t.tid === e.tid && t.args.name === 'CrRendererMain')).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const self = {}, stack = [], count = {}, mean = {};
    for (const e of main) { count[e.name] = (count[e.name] ?? 0) + 1; mean[e.name] = (mean[e.name] ?? 0) + e.dur; }
    for (const event of main) {
      while (stack.length && stack.at(-1).end <= event.ts) stack.pop();
      if (stack.length) self[stack.at(-1).name] -= event.dur;
      self[event.name] = (self[event.name] ?? 0) + event.dur;
      stack.push({ name: event.name, end: event.ts + event.dur });
    }
    return { fps, calls: Object.fromEntries(['Layerize', 'Commit', 'PrePaint', 'Paint', 'UpdateLayoutTree', 'Layout', 'ProxyMain::BeginMainFrame'].map(n => [n, count[n] ?? 0])), selfMs: Object.fromEntries(Object.entries(self).filter(([, v]) => v > 5000).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => [k, Math.round(v / 1000)])) };
  }
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  // Main-thread busy milliseconds per animation frame during one gesture: what the page spends, whatever the display's rate caps the fps at.
  async function measured(gesture) { const before = await taskSeconds(), fps = await gesture(page, 1500), busy = (await taskSeconds() - before) * 1000; return { fps, busyMsPerFrame: Math.round(10 * busy / (fps * 1.5)) / 10 }; }
  const samples = Object.fromEntries(wanted.map(n => [n, { pan: [], zoom: [], busyPan: [], busyZoom: [], traces: [] }]));
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < wanted.length; i++) {
      const name = wanted[(round + i) % wanted.length];
      await fresh();
      if (VARIANTS[name]) await page.addStyleTag({ content: VARIANTS[name] });
      await page.waitForTimeout(400);
      if (trace && round === 0) samples[name].traces.push(await traced(async () => pan(page, 1500)));
      for (let s = 0; s < 2; s++) {
        await page.waitForTimeout(400); const p = await measured(pan); samples[name].pan.push(p.fps); samples[name].busyPan.push(p.busyMsPerFrame);
        await page.waitForTimeout(400); const z = await measured(zoom); samples[name].zoom.push(z.fps); samples[name].busyZoom.push(z.busyMsPerFrame);
      }
    }
  }
  const summary = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, { pan: median(v.pan), zoom: median(v.zoom), panRange: [Math.min(...v.pan), Math.max(...v.pan)], busyPan: median(v.busyPan), busyZoom: median(v.busyZoom) }]));
  const scale = Number(/scale\(([\d.]+)\)/.exec(await page.locator('.react-flow__viewport').getAttribute('style'))?.[1]);
  const result = { node: process.version, viewportScaleAtStart: scale, chromium: browser.version(), headless: !process.argv.includes('--headed'), zoomLevel: level, rounds, samples, summary };
  console.log(JSON.stringify(result.summary, null, 1));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify(result, null, 1));
} finally {
  await browser?.close(); await host?.stop();
  await rm(project, { recursive: true, force: true });
}
