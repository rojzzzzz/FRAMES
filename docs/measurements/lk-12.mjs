// Usage: node docs/measurements/lk-12.mjs <dist directory> <noise|photo> [--repeats 3] [--shots <directory>]
// Measures what four different 1200 x 630 JPEG covers cost on a scratch board: bytes saved and time from paste to the card showing the cover.
// Run from the checkout after npm run build, on an idle PC. See lk-12.md.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { median } from './lk-bench.mjs';

const [dist, set] = process.argv.slice(2);
const option = name => process.argv[process.argv.indexOf(name) + 1];
const repeats = Number(process.argv.includes('--repeats') ? option('--repeats') : 3), shots = process.argv.includes('--shots') ? resolve(option('--shots')) : undefined;
assert(dist && ['noise', 'photo'].includes(set), 'Usage: node lk-12.mjs <dist directory> <noise|photo> [--repeats 3] [--shots <directory>]');
const { launch } = await import(pathToFileURL(resolve(dist, 'server/host.js')).href);

const WIDTH = 1200, HEIGHT = 630;
/** The seeded random noise LK-08 measured: as hard to compress as a picture gets. */
async function noise(index) {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  let seed = 42;
  for (let i = 0; i < pixels.length; i++) { seed = Math.imul(seed, 1664525) + 1013904223 | 0; pixels[i] = seed >>> 24; }
  const picture = sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } });
  return picture.composite([{ input: { create: { width: 100, height: 100, channels: 3, background: '#000' } }, left: index * 100, top: 0 }]).jpeg({ quality: 85 }).toBuffer();
}
/** A photo-like cover: smooth colour at several scales, grain, and hard edges, the kind a site serves as its social picture. */
async function photo(index) {
  const grain = new Float32Array(WIDTH * HEIGHT * 3);
  let seed = 7 + index * 101;
  const random = () => { seed = Math.imul(seed, 1664525) + 1013904223 | 0; return (seed >>> 8) / 16777216; };
  for (const [sigma, amplitude] of [[40, 90], [12, 50], [4, 26], [1.2, 14], [0.5, 8]]) {
    const raw = Buffer.alloc(WIDTH * HEIGHT * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = Math.round(random() * 255);
    const blurred = await sharp(raw, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } }).blur(sigma).normalise().raw().toBuffer();
    for (let i = 0; i < blurred.length; i++) grain[i] += (blurred[i] - 128) / 128 * amplitude;
  }
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  const tint = [1.1 - index * 0.05, 0.9 + index * 0.05, 1];
  for (let i = 0; i < pixels.length; i++) pixels[i] = Math.max(0, Math.min(255, Math.round(128 + grain[i] * tint[i % 3])));
  const shapes = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><polygon points="0,630 ${300 + index * 120},260 ${700 + index * 120},630" fill="#10202a" opacity=".55"/><circle cx="${930 - index * 150}" cy="180" r="90" fill="#fff3c4" opacity=".8"/></svg>`;
  return sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } }).composite([{ input: Buffer.from(shapes) }]).jpeg({ quality: 85 }).toBuffer();
}
const covers = await Promise.all([0, 1, 2, 3].map(set === 'noise' ? noise : photo));

const web = createServer((request, response) => {
  const index = Number(request.url.split('/').pop()) % 4;
  if (request.url.startsWith('/cover/')) { response.writeHead(200, { 'Content-Type': 'image/jpeg' }); response.end(covers[index]); }
  else { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(request.url === '/warm-up' ? '<title>Warm-up</title>' : `<title>Plan ${index}</title><meta property="og:image" content="/cover/${index}">`); }
});
web.listen(0, '127.0.0.1'); await once(web, 'listening');
const site = `http://plan.test:${web.address().port}`;
const browser = await chromium.launch({ channel: 'msedge' });

async function run(project, page) {
  const file = name => join(project, '.frames', name);
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  const host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async name => name === 'plan.test' ? ['127.0.0.1'] : [], isBlocked: ip => ip !== '127.0.0.1' } });
  try {
    await page.goto(host.url); await saved();
    // The first paste in a fresh browser pays for starting everything up, so it is a page without a cover and is not counted.
    await page.evaluate(async url => {
      const data = new DataTransfer(); data.setData('text/plain', url);
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      while (!document.querySelector('.link-card')) await new Promise(resolve => requestAnimationFrame(resolve));
    }, `${site}/warm-up`);
    await saved();
    const pasteMs = [];
    for (let i = 0; i < 4; i++) {
      pasteMs.push(await page.evaluate(async url => {
        const data = new DataTransfer(); data.setData('text/plain', url);
        const cards = () => document.querySelectorAll('.link-art img');
        const before = cards().length, start = performance.now();
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        while (cards().length <= before || !cards()[before].naturalWidth) {
          if (performance.now() - start > 10000) throw Error('No decoded preview');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return Math.round(performance.now() - start);
      }, `${site}/page/${i}`));
      await saved();
    }
    const board = JSON.parse(await readFile(file('board.json')));
    const assets = await Promise.all(Object.values(board.assets).map(async asset => ({ type: asset.mediaType, bytes: (await stat(file(asset.path))).size })));
    return { pasteMs, assetBytes: assets.map(a => a.bytes), assetTypes: assets.map(a => a.type), total: assets.reduce((sum, a) => sum + a.bytes, 0) };
  } finally { await host.stop(); }
}

/** Zooms the board to its largest (2.5) around the first card and photographs it at this pixel density. */
async function shoot(density, path) {
  const project = await mkdtemp(join(tmpdir(), 'frames-lk12-shot-'));
  const host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async name => name === 'plan.test' ? ['127.0.0.1'] : [], isBlocked: ip => ip !== '127.0.0.1' } });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: density });
  try {
    const page = await context.newPage();
    await page.goto(host.url); await page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
    await page.evaluate(async url => {
      const data = new DataTransfer(); data.setData('text/plain', url);
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      while (!document.querySelector('.link-art img')?.naturalWidth) await new Promise(resolve => requestAnimationFrame(resolve));
    }, `${site}/page/0`);
    const art = page.locator('.link-art').first(), box = await art.boundingBox();
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.evaluate(([x, y]) => document.querySelector('.react-flow__pane').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -40, clientX: x, clientY: y })), [box.x + box.width / 2, box.y + box.height / 2]);
      await page.waitForTimeout(30);
    }
    await page.mouse.click(box.x - 20, box.y - 20);
    const scale = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a);
    await page.waitForTimeout(600);
    const zoomed = await art.boundingBox();
    await page.mouse.click(5, 5);
    await page.mouse.move(5, 5);
    await page.screenshot({ path, clip: { x: Math.max(0, zoomed.x), y: Math.max(0, zoomed.y), width: Math.min(1440 - zoomed.x, zoomed.width), height: Math.min(900 - zoomed.y, zoomed.height) } });
    return { zoom: Math.round(scale * 100) / 100, artCssPixels: { width: Math.round(zoomed.width), height: Math.round(zoomed.height) } };
  } finally { await context.close(); await host.stop(); await rm(project, { recursive: true, force: true }); }
}

const results = [];
try {
  for (let i = 0; i < repeats; i++) {
    const project = await mkdtemp(join(tmpdir(), 'frames-lk12-'));
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try { results.push(await run(project, await context.newPage())); }
    finally { await context.close(); await rm(project, { recursive: true, force: true }); }
  }
  const view = shots ? { dpr2: await shoot(2, join(shots, `${set}-dpr2.png`)), dpr1: await shoot(1, join(shots, `${set}-dpr1.png`)) } : undefined;
  console.log(JSON.stringify({ dist, set, node: process.version, browser: browser.version(), originalBytes: covers.map(c => c.length), runs: results,
    medianPasteMs: median(results.flatMap(r => r.pasteMs)), totalBytes: median(results.map(r => r.total)), view }));
} finally { await browser.close(); web.closeAllConnections(); web.close(); }
