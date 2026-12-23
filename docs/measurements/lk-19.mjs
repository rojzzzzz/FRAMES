// Run from the checkout after npm run build. See lk-19.md. The LK-08 board: 120 video links, previews only, wheel pan. Per-frame cost of a pan by trace category.
// The board is 120 Vimeo links on clouds, the cards the LK-08 board had before YouTube links became chips; --youtube makes it 120 YouTube chips, which have no cloud.
// node docs/measurements/lk-19.mjs --states before,after [--before .scratch/before/dist] [--rounds 4] [--zoom 1] [--channel msedge] [--headed] [--out file.json]
// --grid is a build with only the dotted background changed. A state is a build and, after a plus sign, a stylesheet applied in place: `before+no cloud`. `before` is the build in --before (the build without the change), `after` is dist.
// The states alternate every round in one browser, so they see the same machine load.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { median, pan, zoom } from './lk-bench.mjs';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const rounds = Number(argument('--rounds') ?? 4), level = Number(argument('--zoom') ?? 0), moving = argument('--gesture') ?? 'pan';
const builds = { before: resolve(argument('--before') ?? '.scratch/before/dist'), after: resolve(argument('--after') ?? 'dist'), ...argument('--grid') ? { grid: resolve(argument('--grid')) } : {} };
// Candidate costs, removed in place from a build: what a pan costs without a part shows what the part adds.
const CANDIDATES = {
  'no cloud': '.link-cloud, .link-ground { display: none !important }',
  'no cloud filter': '.link-cloud g { filter: none !important }',
  'no dotted background': '.react-flow__background, .board-grid { display: none !important }',
  'no card content': '.link-card > * { display: none !important }',
  'no nodes': '.react-flow__node { display: none !important }',
  'no cloud gradient': '.link-cloud g { fill: #fff !important }',
  'no cloud shapes': '.link-cloud g { display: none !important }',
  'handles hidden': '.react-flow__handle.connector-handle { visibility: hidden !important }',
  'dots as image': ".board-grid-dots { background: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Ccircle cx='.625' cy='.625' r='.625' fill='%23b5bcb2'/%3E%3C/svg%3E\") 0 0 / var(--grid-tile) var(--grid-tile) !important }",
  'dots as mask': ".board-grid-dots { background: #b5bcb2 !important; mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Ccircle cx='.625' cy='.625' r='.625'/%3E%3C/svg%3E\") 0 0 / var(--grid-tile) var(--grid-tile) !important }",
  'dots no will-change': '.board-grid-dots { will-change: auto !important }',
  'dots opaque': '.board-grid-dots { background-color: var(--canvas) !important }',
  'no handles': '.react-flow__handle { display: none !important }',
  'no lift stacking': '.link-lift { z-index: auto !important }',
  'no face clip': '.link-face { overflow: visible !important; border-radius: 0 !important }',
  'no clamps': '.link-title, .link-description, .link-url { display: block !important; overflow: visible !important }',
  'no face shadow': '.link-face { box-shadow: none !important }',
  'no buttons': '.link-open-live { display: none !important }',
  'no art': '.link-art { display: none !important }',
  'no body': '.link-body { display: none !important }',
  'no ground': '.link-ground { display: none !important }',
  'no rotate': '.canvas-object { transform: none !important }',
  'no node transform': '.react-flow__node { transform: none !important }',
};
// Variants that rewrite the page after it loads, for what a stylesheet cannot do.
const SCRIPTS = {
  // Each cloud as one image: its colours resolved, the canvas padded so the shadow is not clipped.
  'cloud image': () => {
    const colour = (el, name) => { const probe = document.createElement('i'); probe.style.color = `var(${name})`; el.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; };
    const shapes = [[62, 80, 38], [112, 56, 46], [178, 44, 54], [248, 54, 48], [306, 76, 38], [340, 94, 24], [30, 98, 22]];
    for (const svg of document.querySelectorAll('svg.link-cloud')) {
      const [puff, edge, glow] = ['--puff', '--puff-edge', '--glow'].map(name => colour(svg, name));
      const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-60 -40 500 220" preserveAspectRatio="none"><defs><radialGradient id="g" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="${puff}"/><stop offset=".75" stop-color="${puff}"/><stop offset="1" stop-color="${edge}"/></radialGradient><filter id="f" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="${glow}"/></filter></defs><g fill="url(#g)" filter="url(#f)">${shapes.map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`).join('')}<rect x="30" y="80" width="320" height="38" rx="19"/></g></svg>`;
      const image = document.createElement('img');
      image.src = 'data:image/svg+xml,' + encodeURIComponent(source);
      image.style.cssText = 'position:absolute;left:-15.79%;top:-30.77%;width:131.58%;height:169.23%;max-width:none';
      const box = document.createElement('div'); box.className = 'link-cloud'; box.style.overflow = 'visible'; box.append(image);
      svg.replaceWith(box);
    }
  },
  'node left top': () => { for (const node of document.querySelectorAll('.react-flow__node')) { const [, x, y] = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(node.style.transform) ?? []; node.style.transform = 'none'; node.style.left = x + 'px'; node.style.top = y + 'px'; } },
};
const wanted = (argument('--states') ?? 'before,after').split(',').map(name => { const [build, variant] = name.split('+'); return { name, build, css: variant && !SCRIPTS[variant] ? CANDIDATES[variant] ?? Error('no variant ' + variant) : '', script: variant && SCRIPTS[variant] }; });
for (const state of wanted) if (!builds[state.build] || state.css instanceof Error) throw state.css ?? Error('no build ' + state.build);

const project = await mkdtemp(join(tmpdir(), 'frames-lk19-'));
const hosts = {};
let browser;
try {
  browser = await chromium.launch({ channel: argument('--channel'), headless: !process.argv.includes('--headed') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  async function hostFor(build) {
    if (hosts[build]) return hosts[build];
    const { launch } = await import(pathToFileURL(join(builds[build], 'server', 'host.js')).href);
    const folder = join(project, build); await mkdir(folder);
    const host = await launch(folder, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
    await page.goto(host.url); await saved();
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    const { revision } = JSON.parse(await readFile(join(folder, '.frames', 'board.json')));
    const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i,
        url: argument('--youtube') ? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' : 'https://vimeo.com/76979871', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) } }) });
    if (response.status !== 200) throw Error(await response.text());
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    return hosts[build] = host;
  }
  async function fresh(build) {
    const host = await hostFor(build);
    await page.goto(host.url); await saved();
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved();
    await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120).catch(async error => { console.error(await page.evaluate(() => ({ nodes: document.querySelectorAll('.react-flow__node').length, live: document.querySelectorAll('.link-card').length, url: location.href }))); throw error; });
    await page.waitForFunction(() => { const transform = document.querySelector('.react-flow__viewport').style.transform; return new Promise(resolve => setTimeout(() => resolve(transform === document.querySelector('.react-flow__viewport').style.transform), 300)); });
    if (level) await page.evaluate(() => { const pane = document.querySelector('.react-flow__pane'); for (let i = 0; i < 40; i++) pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -30, clientX: 200, clientY: 150 })); });
    await page.waitForTimeout(300);
  }
  const gesture = moving === 'zoom' ? zoom : pan;
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  const MAIN = ['Layerize', 'PrePaint', 'Paint', 'UpdateLayoutTree', 'Layout', 'Commit', 'FunctionCall', 'EventDispatch', 'RunMicrotasks', 'HitTest'];
  const RASTER = ['RasterTask', 'ImageDecodeTask'];
  const COMPOSITE = ['CompositeLayers', 'DrawFrame', 'Display::DrawAndSwap', 'Graphics.Pipeline.DrawAndSwap', 'TileManager::PrepareTiles', 'LayerTreeHostImpl::PrepareToDraw'];
  // One pan under trace: self time per event name, in ms per animation frame, split by thread kind (renderer main, raster workers, compositor and GPU).
  async function traced() {
    await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'viz', 'gpu', 'toplevel', 'benchmark'] });
    const before = await taskSeconds(), fps = await gesture(page, 1500), busy = (await taskSeconds() - before) * 1000;
    const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
    const frames = Math.max(1, Math.round(fps * 1.5));
    const threads = new Map();
    for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threads.set(e.pid + ':' + e.tid, e.args.name);
    const mainThread = events.find(e => e.ph === 'M' && e.name === 'thread_name' && e.args.name === 'CrRendererMain' && events.some(x => x.pid === e.pid && x.tid === e.tid && x.name === 'Layerize'));
    const result = { fps, frames, busyMsPerFrame: Math.round(10 * busy / frames) / 10, main: {}, raster: {}, composite: {}, layerCount: undefined };
    if (!mainThread) return result;
    const cpu = !process.argv.includes('--wall'); // thread CPU time, so another process taking the core does not count against the page
    const total = (names, filter) => Object.fromEntries(names.map(name => [name, Math.round(100 * events.filter(e => e.ph === 'X' && e.name === name && filter(e)).reduce((sum, e) => sum + (cpu ? e.tdur ?? e.dur : e.dur), 0) / 1000 / frames) / 100]));
    result.main = total(MAIN, e => e.pid === mainThread.pid && e.tid === mainThread.tid);
    result.raster = total(RASTER, () => true);
    result.composite = total(COMPOSITE, () => true);
    return result;
  }
  const samples = Object.fromEntries(wanted.map(state => [state.name, []]));
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < wanted.length; i++) {
      const state = wanted[(round + i) % wanted.length];
      await fresh(state.build);
      if (state.css) await page.addStyleTag({ content: state.css });
      if (state.script) await page.evaluate(state.script);
      await page.waitForTimeout(400);
      samples[state.name].push(await traced());
    }
  }
  const field = (list, pick) => { const values = list.map(pick).filter(v => v !== undefined); return values.length ? { median: median(values), min: Math.min(...values), max: Math.max(...values) } : undefined; };
  const keys = group => [...new Set(Object.values(samples).flat().flatMap(s => Object.keys(s[group])))];
  const summary = Object.fromEntries(Object.entries(samples).map(([name, list]) => [name, {
    fps: field(list, s => s.fps), busyMsPerFrame: field(list, s => s.busyMsPerFrame),
    ...Object.fromEntries(['main', 'raster', 'composite'].map(group => [group, Object.fromEntries(keys(group).map(k => [k, field(list, s => s[group][k])]))])),
  }]));
  const result = { node: process.version, chromium: browser.version(), headless: !process.argv.includes('--headed'), gesture: moving, zoomLevel: level, rounds, samples, summary };
  const row = (name, f) => f ? `${f.median} [${f.min}-${f.max}]` : '-';
  for (const [name, s] of Object.entries(summary)) console.log(name.padEnd(28), 'fps', row(name, s.fps), 'busy', row(name, s.busyMsPerFrame), '| main', Object.entries(s.main).map(([k, v]) => `${k} ${row(k, v)}`).join(', '), '| raster', row('', s.raster.RasterTask), '| composite', Object.entries(s.composite).filter(([, v]) => v?.median).map(([k, v]) => `${k} ${row(k, v)}`).join(', '));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify(result, null, 1));
} finally {
  await browser?.close();
  for (const host of Object.values(hosts)) await host.stop();
  await rm(project, { recursive: true, force: true });
}
