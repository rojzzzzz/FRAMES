// Run from the checkout after npm run build. See lk-11.md.
// node docs/measurements/lk-11.mjs [--scenario links|html|churn|control] [--cycles 20] [--buffer 4] [--settle 0] [--lk08] [--real] [--embeds 8] [--blank] [--check] [--out file.json]
// --real loads public, signed-out YouTube embeds from a board on localhost instead of local stand-ins (links scenario only; 127.0.0.1 is refused, see LK-20).
// --embeds sets how many views each cycle opens. --blank, with churn, sends each frame to about:blank before removing it.
// --lk08 puts LK-08's board under the links scenario: 120 YouTube cards, of which eight are opened and closed each cycle.
// Opens and closes live views on one board again and again, forcing garbage collection before every reading, and reports what a closed view leaves behind.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';

assert.equal(process.platform, 'win32', 'lk-11.mjs reads each process\'s private bytes with PowerShell, so it runs on Windows only');
const argument = name => { const value = process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined; assert(value === undefined || !value.startsWith('--'), `${name} needs a value`); return value; };
const scenario = argument('--scenario') ?? 'links', cycles = Number(argument('--cycles') ?? 20);
const embeds = Number(argument('--embeds') ?? 8), blank = process.argv.includes('--blank'), real = process.argv.includes('--real'), lk08 = process.argv.includes('--lk08'), buffer = Number(argument('--buffer') ?? 4), settle = Number(argument('--settle') ?? 0);
assert(['links', 'html', 'churn', 'control'].includes(scenario), 'Unknown scenario');
assert([cycles, embeds, buffer, settle].every(Number.isFinite) && cycles >= 1 && (!process.argv.includes('--check') || cycles >= 3), 'Numbers must be numbers, and --check needs 3 cycles or more');

// A stand-in for a provider page: an animated canvas, a typed field, a few megabytes of its own data, a timer, and a listener on its window.
const fixture = '<input aria-label="Note"><canvas width="320" height="180"></canvas><script>' +
  'window.data = new Uint8Array(' + buffer * 1048576 + ').fill(7); window.addEventListener("message", () => {}); setInterval(() => { window.data[0]++; }, 250);' +
  'const ctx = document.querySelector("canvas").getContext("2d"); function tick(t) { ctx.clearRect(0, 0, 320, 180); ctx.fillRect(t / 10 % 320, 60, 30, 30); requestAnimationFrame(tick) } tick(0)</script>';
const app = '<!doctype html><title>App</title><canvas width="200" height="100"></canvas><script>' +
  'const data = new Uint8Array(' + buffer * 1048576 + ').fill(3); setInterval(() => { data[0]++; }, 250); addEventListener("message", () => {});' +
  'const ctx = document.querySelector("canvas").getContext("2d"); function tick(t) { ctx.clearRect(0, 0, 200, 100); ctx.fillRect(t / 10 % 200, 40, 20, 20); requestAnimationFrame(tick) } tick(0)</script>';
// Pages from five providers' embed addresses.
const links = ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://vimeo.com/76979871', 'https://vimeo.com/22439234',
  'https://www.loom.com/share/0123456789abcdef0123456789abcdef', 'https://www.loom.com/share/fedcba98765432100123456789abcdef',
  'https://www.figma.com/design/AbCdEf123/Board', 'https://miro.com/app/board/uXjVAbCd123=/'];

const project = await mkdtemp(join(tmpdir(), 'frames-lk11-'));
let host, browser;
try {
  host = await launch(project, real ? { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
  }, links: { lookup: async () => [], isBlocked: () => true } } : { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  await page.goto(real ? host.url.replace('127.0.0.1', 'localhost') : host.url); await saved();
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const call = async (tool, args) => {
    const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
    const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: tool + revision + Math.random(), tool, arguments: { basedOn: revision, ...args } }) });
    assert.equal(response.status, 200, await response.text());
  };
  if (lk08) await call('add_objects', { objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) });
  else if (real) await call('add_objects', { objects: Array.from({ length: 8 }, (_, i) => ({ type: 'link', text: 'Video ' + i, url: 'https://www.youtube.com/watch?v=' + ['dQw4w9WgXcQ', 'jNQXAC9IVRw'][i % 2], x: i % 4 * 420, y: Math.floor(i / 4) * 360, width: 400, height: 330 })) });
  else await call('add_objects', { objects: links.map((url, i) => ({ type: 'link', text: 'Link ' + i, url, x: i % 4 * 420, y: Math.floor(i / 4) * 360, width: 400, height: 330 })) });
  for (let i = 0; i < 2; i++) await call('attach_asset', { text: app, name: `app${i}.html`, x: i * 420, y: 760, width: 400, height: 330 });
  await page.reload(); await saved();
  await page.waitForFunction(count => document.querySelectorAll('.link-open-live, .youtube-play').length === count, lk08 ? 120 : 8);
  await page.waitForFunction(() => document.querySelectorAll('.html-document-run').length === 2);
  const providers = new Set(['www.youtube.com', 'player.vimeo.com', 'vimeo.com', 'www.loom.com', 'embed.figma.com', 'miro.com']);
  if (!real) await page.route(url => providers.has(url.hostname), route => route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: fixture }));
  const cdp = await page.context().newCDPSession(page), system = await browser.newBrowserCDPSession();
  await cdp.send('Runtime.enable');

  // 'churn' makes the same sandboxed frames from a few lines of script, with none of the board's code around them: the baseline for 'html'.
  let appSrc;
  if (scenario === 'churn' && !real) {
    await page.locator('.html-document-run').first().click();
    appSrc = await page.locator('iframe[sandbox="allow-scripts allow-forms"]').getAttribute('src');
    await page.locator('.html-document-run').first().click();
    await page.waitForFunction(() => !document.querySelector('iframe[sandbox="allow-scripts allow-forms"]'));
  }
  const framesOpen = () => page.frames().length - 1;
  async function open() {
    if (scenario === 'links') {
      await page.locator('.link-open-live, .youtube-play').evaluateAll((buttons, count) => buttons.slice(0, count).forEach(b => b.click()), embeds);
      if (real) { await page.waitForFunction(count => document.querySelectorAll('.link-live-embed iframe').length === count, embeds); await page.waitForTimeout(4000); }
      else await Promise.all(Array.from({ length: embeds }, (_, i) => page.frameLocator('.link-live-embed iframe').nth(i).locator('canvas').waitFor()));
    } else if (scenario === 'html') {
      await page.locator('.html-document-run').evaluateAll(buttons => buttons.forEach(b => b.click()));
      await Promise.all(Array.from({ length: 2 }, (_, i) => page.frameLocator('iframe[sandbox="allow-scripts allow-forms"]').nth(i).locator('canvas').waitFor()));
    } else if (scenario === 'churn' && real) {
      // The same public YouTube pages the links scenario opens, made by a few lines of script with none of the board's code around them.
      await page.evaluate(async count => {
        await Promise.all(Array.from({ length: count }, (_, i) => new Promise(resolve => {
          const frame = document.createElement('iframe');
          frame.className = 'churn'; frame.referrerPolicy = 'strict-origin-when-cross-origin'; frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write';
          frame.src = 'https://www.youtube.com/embed/' + ['dQw4w9WgXcQ', 'jNQXAC9IVRw'][i % 2] + '?autoplay=1'; frame.onload = resolve; document.body.append(frame);
        })));
      }, embeds);
      await page.waitForTimeout(4000);
    } else if (scenario === 'churn') {
      await page.evaluate(async src => {
        await Promise.all([0, 1].map(() => new Promise(resolve => {
          const frame = document.createElement('iframe');
          frame.className = 'churn'; frame.setAttribute('sandbox', 'allow-scripts allow-forms'); frame.src = src; frame.onload = resolve; document.body.append(frame);
        })));
      }, appSrc);
    }
  }
  async function close() {
    if (scenario === 'links') {
      await page.locator('.link-live-close, .youtube-action[aria-label="Close live view"]').evaluateAll(buttons => buttons.forEach(b => b.click()));
      await page.waitForFunction(() => !document.querySelector('.link-live-embed iframe'));
    } else if (scenario === 'html') {
      await page.locator('.html-document-run').evaluateAll(buttons => buttons.forEach(b => b.click()));
      await page.waitForFunction(() => !document.querySelector('iframe[sandbox="allow-scripts allow-forms"]'));
    } else if (scenario === 'churn') {
      if (blank) await page.evaluate(() => Promise.all([...document.querySelectorAll('iframe.churn')].map(frame => new Promise(resolve => { frame.onload = resolve; frame.src = 'about:blank'; }))));
      await page.evaluate(() => document.querySelectorAll('iframe.churn').forEach(frame => frame.remove()));
    }
  }
  // Count the objects of one class the page still holds after garbage collection, detached ones included.
  async function instances(expression) {
    const { result } = await cdp.send('Runtime.evaluate', { expression });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const { result: length } = await cdp.send('Runtime.callFunctionOn', { objectId: objects.objectId, functionDeclaration: 'function() { return this.length }', returnByValue: true });
    await cdp.send('Runtime.releaseObject', { objectId: objects.objectId }); await cdp.send('Runtime.releaseObject', { objectId: result.objectId });
    return length.value;
  }
  async function sample(label) {
    for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(700);
    for (let i = 0; i < 2; i++) await cdp.send('HeapProfiler.collectGarbage');
    const counters = await cdp.send('Memory.getDOMCounters');
    const { processInfo } = await system.send('SystemInfo.getProcessInfo');
    // Private bytes per process, summed by the kind of process Chromium reports; Windows only.
    const sizes = Object.fromEntries(execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Id ${processInfo.map(p => p.id).join(',')} | ForEach-Object { $_.Id.ToString() + ' ' + $_.PrivateMemorySize64 }`],
      { windowsHide: true }).toString().trim().split(/\r?\n/).map(line => line.split(' ')));
    const byType = {};
    for (const p of processInfo) { assert(Number.isFinite(Number(sizes[p.id])), `Process ${p.id} ended before it was read`); byType[p.type] = (byType[p.type] ?? 0) + Number(sizes[p.id]) / 1048576; }
    return { label, heapMB: (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576, documents: counters.documents, nodes: counters.nodes, listeners: counters.jsEventListeners,
      frames: framesOpen(), iframeElements: await instances('HTMLIFrameElement.prototype'), processes: processInfo.length, privateMB: Object.values(byType).reduce((a, b) => a + b, 0), byType };
  }

  const readings = [await sample('start')];
  let peak;
  for (let i = 1; i <= cycles; i++) {
    await open();
    if (i === 1 || i === cycles) { peak ??= {}; peak[i] = await sample('open ' + i); }
    await close();
    readings.push(await sample('closed ' + i));
  }
  // Idle, with nothing open: whatever Chromium was only holding on to is returned in time.
  if (settle) { await page.waitForTimeout(settle * 1000); readings.push(await sample('idle ' + settle + ' s')); }
  const result = { node: process.version, chromium: browser.version(), scenario, cycles, buffer, lk08, real, embeds, blank, readings, peak, errors };
  console.log(JSON.stringify(result));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify(result, null, 2));
  if (process.argv.includes('--check')) {
    const last = readings.at(-1), warm = readings[3];
    for (const key of ['documents', 'nodes', 'listeners', 'frames', 'iframeElements']) assert(last[key] <= warm[key], `${key} grew: ${warm[key]} after 3 cycles, ${last[key]} after ${cycles}`);
  }
} finally {
  await browser?.close(); await host?.stop(); await rm(project, { recursive: true, force: true });
}
