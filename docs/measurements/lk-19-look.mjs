// Run from the checkout after npm run build. Compares the board before and after LK-19, pixel by pixel, in one browser on one project folder: the dotted background and the clouds.
// node docs/measurements/lk-19-look.mjs [--before .scratch/before/dist] [--shots dir] [--out look.json] [--channel msedge]
// The folder is opened by each build in turn, so both see the same board, the same participant and the same window. The hovered card bobs for ever: both shots are taken at the same moment of the bob.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const builds = { before: resolve(argument('--before') ?? '.scratch/before/dist'), after: resolve('dist') };
const project = await mkdtemp(join(tmpdir(), 'frames-lk19-look-'));
let browser;
const shots = Object.fromEntries(Object.keys(builds).map(name => [name, {}]));
async function visit(build, seed) {
  const { launch } = await import(pathToFileURL(join(builds[build], 'server', 'host.js')).href);
  const host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  try {
    const page = await context.newPage();
    const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
    await page.goto(host.url); await saved();
    if (seed) {
      const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
      const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
      const objects = [...Array.from({ length: 9 }, (_, i) => ({ type: 'link', text: 'Video ' + i, url: 'https://vimeo.com/76979871', x: i % 3 * 400, y: Math.floor(i / 3) * 340 })),
        { type: 'link', text: 'Plan', url: 'https://example.org/plan', x: 1300, y: 0 }, { type: 'link', text: 'Clip', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: 1300, y: 340 },
        { type: 'note', text: 'A note beside the cards', x: 1700, y: 0 }];
      const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Look', 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects } }) });
      if (response.status !== 200) throw Error(await response.text());
    }
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    for (const theme of ['light', 'dark']) for (const [level, steps] of [['fit', 0], ['middle', 10], ['close', 24]]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.reload(); await saved(); await page.waitForSelector('.canvas-object.link');
      await page.waitForFunction(() => { const t = document.querySelector('.react-flow__viewport').style.transform; return new Promise(r => setTimeout(() => r(t === document.querySelector('.react-flow__viewport').style.transform), 400)); });
      await page.evaluate(steps => { const pane = document.querySelector('.react-flow__pane'); for (let i = 0; i < steps; i++) pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -40, clientX: 300, clientY: 250 })); }, steps);
      await page.waitForTimeout(600);
      const view = await page.locator('.react-flow__viewport').getAttribute('style');
      const card = page.locator('.canvas-object.link').nth(await page.evaluate(() => { const middle = [innerWidth / 2, innerHeight / 2]; return [...document.querySelectorAll('.canvas-object.link')].map((el, i) => { const b = el.getBoundingClientRect(); return [i, Math.hypot(b.x + b.width / 2 - middle[0], b.y + b.height / 2 - middle[1])]; }).sort((a, b) => a[1] - b[1])[0][0]; }));
      for (const state of ['rest', 'hovered', 'selected']) {
        if (state === 'hovered') { await page.mouse.move(0, 0); await card.hover(); await page.waitForTimeout(700); }
        if (state === 'selected') { const box = await card.boundingBox(); await page.mouse.click(Math.max(box.x, 100) + 10, Math.max(box.y, 100) + 10); await page.mouse.move(1400, 880); await page.waitForTimeout(500); }
        await page.evaluate(() => document.getAnimations().forEach(a => { a.pause(); a.currentTime = 1500; }));
        await page.waitForTimeout(250);
        shots[build][`${theme}-${level}-${state}`] = { view, png: await page.screenshot() };
      }
    }
    await page.close();
  } finally { await host.stop(); }
}
try {
  browser = await chromium.launch({ channel: argument('--channel') });
  var context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await visit('before', true); await visit('after', false);
  const page = await context.newPage();
  const compare = (a, b) => page.evaluate(async ([a, b]) => {
    const load = async data => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode(); const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0); return ctx.getImageData(0, 0, c.width, c.height).data; };
    const [x, y] = await Promise.all([load(a), load(b)]); let count = 0, largest = 0, over8 = 0, over40 = 0;
    for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (d) count++; if (d > 8) over8++; if (d > 40) over40++; if (d > largest) largest = d; }
    return { differing: count, over8, over40, largestChannelDifference: largest, of: x.length / 4 };
  }, [a.toString('base64'), b.toString('base64')]);
  const out = argument('--shots'); if (out) await mkdir(out, { recursive: true });
  const results = [];
  for (const name of Object.keys(shots.before)) {
    const before = shots.before[name], after = shots.after[name];
    results.push({ name, sameView: before.view === after.view, ...await compare(before.png, after.png) });
    if (out && name.endsWith('-rest')) { await writeFile(join(out, name + '-before.png'), before.png); await writeFile(join(out, name + '-after.png'), after.png); }
  }
  console.log(JSON.stringify({ browser: browser.version(), states: results.length, results }, null, 1));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ browser: browser.version(), results }, null, 1));
} finally {
  await browser?.close();
  await rm(project, { recursive: true, force: true });
}
