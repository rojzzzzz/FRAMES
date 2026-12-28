// What a pan costs with the presence row on screen, measured as in LK-19 (docs/measurements/lk-19.mjs): 120 link cards, the
// whole board, a wheel pan, main-thread milliseconds a frame. Run from the checkout after `npm run build`, with a build of
// the branch point in --before:  node docs/validation/ds-01/pan.mjs --before .scratch/before/dist [--rounds 6] [--out file.json]
// Each state has its own host; its guests are cookies that poll as open boards do. `ringed` marks the first icon as a
// working agent's, so the spinning ring runs while the board pans.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { median, pan } from '../../measurements/lk-bench.mjs';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const rounds = Number(argument('--rounds') ?? 6);
const before = resolve(argument('--before') ?? '.scratch/before/dist'), after = resolve('dist');
const STATES = [
  { name: 'origin/main', build: before, guests: 4 },
  { name: 'alone', build: after, guests: 0 },
  { name: '4 online', build: after, guests: 4 },
  { name: '4 online, ringed', build: after, guests: 4, ring: true },
];
const project = await mkdtemp(join(tmpdir(), 'frames-ds01-pan-'));
const hosts = [], timers = [];
let browser;
try {
  browser = await chromium.launch({ channel: argument('--channel') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  for (const [index, state] of STATES.entries()) {
    const { launch } = await import(pathToFileURL(join(state.build, 'server', 'host.js')).href);
    const folder = join(project, String(index)); await mkdir(folder);
    const host = await launch(folder, { share: true, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true }, funnel: async (local, sharing) => {
      sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
      return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
    } });
    hosts.push(host); state.host = host;
    await page.goto(host.url); await saved();
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    const { revision } = JSON.parse(await readFile(join(folder, '.frames', 'board.json')));
    const seeded = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i,
        url: 'https://vimeo.com/76979871', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) } }) });
    if (seeded.status !== 200) throw Error(await seeded.text());
    for (let n = 0; n < state.guests; n++) {
      const origin = new URL(host.publicUrl).origin, forwarded = { 'X-Forwarded-For': '203.0.113.7' };
      const cookie = (await fetch(host.publicUrl, { headers: forwarded })).headers.get('set-cookie').split(';')[0];
      const headers = { ...forwarded, Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' };
      const { id } = await (await fetch(host.publicUrl + 'api/me', { headers })).json();
      const joined = await fetch(host.publicUrl + 'api/commands', { method: 'POST', headers, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name: 'Guest ' + (n + 1) }] }) });
      if (joined.status !== 200) throw Error(await joined.text());
      const poll = () => fetch(host.publicUrl + 'api/board', { headers }).then(response => response.arrayBuffer()).catch(() => {});
      await poll();
      timers.push(setInterval(poll, 750));
    }
  }
  async function fresh(state) {
    await page.goto(state.host.url); await saved();
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved();
    await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120);
    await page.waitForFunction(() => { const transform = document.querySelector('.react-flow__viewport').style.transform; return new Promise(resolve => setTimeout(() => resolve(transform === document.querySelector('.react-flow__viewport').style.transform), 300)); });
    // The host's own first poll comes 750 ms after the page opens.
    await page.waitForTimeout(1500);
    const icons = await page.locator('.presence-who').count();
    const wanted = state.build === before || !state.guests ? 0 : 3;
    if (icons !== wanted) throw Error(`${state.name}: ${icons} icons, expected ${wanted}`);
    if (state.ring) await page.evaluate(() => document.querySelector('.presence-who').setAttribute('data-working', 'true'));
    await page.waitForTimeout(400);
  }
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  async function sample() {
    const started = await taskSeconds(), fps = await pan(page, 1500), busy = (await taskSeconds() - started) * 1000;
    return { fps, busyMsPerFrame: Math.round(10 * busy / Math.max(1, Math.round(fps * 1.5))) / 10 };
  }
  const samples = Object.fromEntries(STATES.map(state => [state.name, []]));
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < STATES.length; i++) {
      const state = STATES[(round + i) % STATES.length];
      await fresh(state);
      samples[state.name].push(await sample());
    }
  }
  const field = (list, key) => { const values = list.map(item => item[key]); return { median: median(values), min: Math.min(...values), max: Math.max(...values) }; };
  const summary = Object.fromEntries(Object.entries(samples).map(([name, list]) => [name, { fps: field(list, 'fps'), busyMsPerFrame: field(list, 'busyMsPerFrame') }]));
  for (const [name, s] of Object.entries(summary)) console.log(name.padEnd(18), 'busy', s.busyMsPerFrame.median, `[${s.busyMsPerFrame.min}-${s.busyMsPerFrame.max}]`, 'fps', s.fps.median, `[${s.fps.min}-${s.fps.max}]`);
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ node: process.version, chromium: browser.version(), headless: true, rounds, samples, summary }, null, 1));
} finally {
  timers.forEach(clearInterval);
  await browser?.close();
  for (const host of hosts) await host.stop();
  await rm(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
