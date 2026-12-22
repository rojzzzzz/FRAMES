// Run from the checkout after npm run build. Compares the look of link cards with and without the LK-15 box across the board, in one browser on one board.
// node docs/measurements/lk-15-look.mjs [--out look.json] [--shots dir]
// The box exists only while the board moves, so each state is also shot with the moving attribute forced on.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const FIX_OFF = '[data-spans-links] .react-flow__viewport::before { content: none !important }';
const project = await mkdtemp(join(tmpdir(), 'frames-lk15-look-'));
let host, browser;
try {
  host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  await page.goto(host.url); await saved();
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
  const objects = [...Array.from({ length: 9 }, (_, i) => ({ type: 'link', text: 'Video ' + i, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i % 3 * 400, y: Math.floor(i / 3) * 340 })),
    { type: 'link', text: 'Plan', url: 'https://example.org/plan', x: 1300, y: 0 }, { type: 'note', text: 'A note beside the cards', x: 1300, y: 340 }];
  const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Look', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects } }) });
  if (response.status !== 200) throw Error(await response.text());
  const shots = argument('--shots'); if (shots) await mkdir(shots, { recursive: true });
  const results = [];
  for (const theme of ['light', 'dark']) for (const level of ['low zoom', 'high zoom']) {
    await page.emulateMedia({ colorScheme: theme });
    await page.reload(); await saved(); await page.waitForSelector('.canvas-object.link');
    await page.waitForFunction(() => { const t = document.querySelector('.react-flow__viewport').style.transform; return new Promise(r => setTimeout(() => r(t === document.querySelector('.react-flow__viewport').style.transform), 300)); });
    await page.evaluate(([level]) => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })), [level]);
    if (level === 'high zoom') {
      await page.evaluate(() => { const pane = document.querySelector('.react-flow__pane'); for (let i = 0; i < 25; i++) pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -40, clientX: 300, clientY: 250 })); });
      await page.waitForTimeout(500);
    }
    // The card nearest the middle of the window: clear of the top bar and the toolbar at either zoom.
    const nearest = await page.evaluate(() => { const middle = [innerWidth / 2, innerHeight / 2]; return [...document.querySelectorAll('.canvas-object.link')].map((el, i) => { const b = el.getBoundingClientRect(); return [i, Math.hypot(b.x + b.width / 2 - middle[0], b.y + b.height / 2 - middle[1])]; }).sort((a, b) => a[1] - b[1])[0][0]; });
    const first = page.locator('.canvas-object.link').nth(nearest);
    for (const state of ['rest', 'hovered', 'selected']) {
      if (state === 'hovered') { await page.mouse.move(0, 0); await first.hover(); await page.waitForTimeout(700); }
      if (state === 'selected') { {
        // A point of the card's picture in the clear middle of the window, away from the bars and from the Open live button.
        const box = await first.boundingBox(), left = Math.max(box.x, 100), top = Math.max(box.y, 100);
        await page.mouse.click(left + 10, top + 10);
        if (!await first.evaluate(el => el.closest('.react-flow__node').classList.contains('selected'))) throw Error('The card was not selected');
      } await page.mouse.move(1400, 880); await page.waitForTimeout(500); }
      for (const moving of [false, true]) {
        const png = async (fixOn, moving_ = moving) => {
          const style = fixOn ? null : await page.addStyleTag({ content: FIX_OFF });
          await page.evaluate(moving => {
            const surface = document.querySelector('.react-flow');
            surface.toggleAttribute('data-moving-links', moving); surface.toggleAttribute('data-spans-links', moving);
            for (const [name, value] of Object.entries({ x: '-500px', y: '-500px', width: '4000px', height: '3000px' })) surface.style.setProperty('--board-span-' + name, value);
          }, moving_);
          await page.waitForTimeout(250);
          // The hovered card bobs for ever: both shots are taken at the same moment of the bob.
          await page.evaluate(() => document.getAnimations().forEach(a => { a.pause(); a.currentTime = 1500; }));
          const shot = await page.screenshot(); if (style) await style.evaluate(el => el.remove());
          await page.evaluate(() => { const surface = document.querySelector('.react-flow'); surface.removeAttribute('data-moving-links'); surface.removeAttribute('data-spans-links'); }); return shot;
        };
        const before = await png(false), after = await png(true);
        const compare = (a, b) => page.evaluate(async ([a, b]) => {
          const load = async data => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode(); const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0); return ctx.getImageData(0, 0, c.width, c.height).data; };
          const [x, y] = await Promise.all([load(a), load(b)]); let count = 0, largest = 0, over40 = 0;
          for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (d) count++; if (d > 40) over40++; if (d > largest) largest = d; }
          return { pixels: count, over40, largestChannelDifference: largest, of: x.length / 4 };
        }, [a.toString('base64'), b.toString('base64')]);
        const differing = await compare(before, after);
        // What the existing will-change hint already does while moving, for scale: the board at rest against the same board moving without the box.
        const hint = moving ? await compare(await png(false, false), before) : undefined;
        const name = `${theme}-${level.replace(' ', '-')}-${state}${moving ? '-moving' : ''}`;
        results.push({ name, ...differing, ...(hint && { restAgainstHintOnly: hint }) });
        if (shots && !moving) await writeFile(join(shots, name + '.png'), after);
        if (shots && differing.pixels) { await writeFile(join(shots, name + '-before.png'), before); await writeFile(join(shots, name + '-after.png'), after); }
      }
    }
  }
  console.log(JSON.stringify({ chromium: browser.version(), states: results.length, totalDifferingPixels: results.reduce((a, r) => a + r.pixels, 0), results }, null, 1));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ chromium: browser.version(), results }, null, 1));
} finally {
  await browser?.close(); await host?.stop();
  await rm(project, { recursive: true, force: true });
}
