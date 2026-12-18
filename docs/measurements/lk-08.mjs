// Run from the checkout after npm run build. See lk-08.md for tokenizer setup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';
import { runtimeSession } from '../../dist/server/agent-runtime-session.js';

const median = values => values.toSorted((a,b) => a-b)[Math.floor(values.length/2)];
async function mentions(project) {
  const { getEncoding } = createRequire(join(tmpdir(), 'lk8-token', 'package.json'))('js-tiktoken');
  const encoding = getEncoding('o200k_base');
  let captured;
  const session = runtimeSession({ label: 'Codex', name: 'Codex', project, mcpCommand: { command: 'fake', args: [] },
    turn: async prompt => { captured = prompt; return { reply: 'OK', denied: false }; } });
  const empty = { items: [], omitted: [], truncated: false };
  const payload = { request: { id: 'ask', taskId: 'ask', discussionId: 'thread', text: '@Codex summarize this', from: 'Host', agent: 'Codex' },
    origin: { type: 'link', id: 'plan', url: 'https://example.org/plan', title: 'Plan' },
    selection: empty, attachments: empty, priorObjects: empty, board: { title: 'Plans', revision: 3, hint: '' } };
  const allowed = ['Docs', 'Drive'].map(name => ({ id: name, name, available: true }));
  const settings = { off: undefined, on: { requester: 'host', allowed, denied: [] } };
  const times = { off: [], on: [] }, tokens = {};
  for (let i = 0; i <= 51; i++) {
    for (const mode of Object.keys(settings)) {
      const start = performance.now();
      const result = await session.run(payload, { connectors: settings[mode] });
      if (i) times[mode].push(performance.now() - start);
      assert.equal(result.status, 'completed');
      if (!i) tokens[mode] = encoding.encode(captured).length;
    }
  }
  return { tokens, medianMs: { off: median(times.off), on: median(times.on) } };
}

async function pan(page) {
  return page.evaluate(async () => {
    const pane = document.querySelector('.react-flow__pane');
    const view = document.querySelector('.react-flow__viewport');
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = await frame(), initial = view.style.transform;
    let now = start, count = 0, moved = false;
    while (now - start < 2000) {
      pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: count % 40 < 20 ? 4 : -4 }));
      now = await frame();
      moved ||= initial !== view.style.transform;
      count++;
    }
    if (!moved) throw Error('Canvas did not move');
    return Math.round(10000 * count / (now - start)) / 10;
  });
}

// Include cross-origin frames and compositor memory in the isolated browser's private bytes.
async function privateBytes(browser) {
  if (process.platform !== 'win32') return undefined;
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  const ids = processInfo.map(p => p.id);
  assert(ids.every(Number.isSafeInteger));
  const total = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `(Get-Process -Id ${ids.join(',')} -ErrorAction Stop | Measure-Object PrivateMemorySize64 -Sum).Sum`], { windowsHide: true }));
  assert(total > 0);
  return total;
}

async function measure(page, project, host, site, hits) {
  const file = name => join(project, '.frames', name);
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  await page.goto(host.url); await saved();
  const assetErrors = [];
  page.on('response', response => {
    if (response.url().includes('/api/assets/') && !response.ok()) assetErrors.push(response.status());
  });
  const sizes = async () => {
    const board = JSON.parse(await readFile(file('board.json')));
    const sizes = await Promise.all(Object.values(board.assets).map(async a => (await stat(file(a.path))).size));
    return { json: (await stat(file('board.json'))).size, assets: sizes.reduce((a,b) => a+b,0) };
  };
  const storage = [await sizes()], pasteMs = [];
  for (let i = 0; i < 7; i++) {
    pasteMs.push(await page.evaluate(async url => {
      const data = new DataTransfer(); data.setData('text/plain', url);
      const cards = () => document.querySelectorAll('.link-art img');
      const n = cards().length, start = performance.now();
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      while (cards().length <= n || !cards()[n].naturalWidth) {
        if (performance.now() - start > 10000) throw Error('No decoded preview');
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return Math.round(performance.now() - start);
    }, site + '/page/' + i));
    await saved(); storage.push(await sizes());
  }
  const secret = (await readFile(file('agent-secret'), 'utf8')).trim();
  const { revision } = JSON.parse(await readFile(file('board.json')));
  const objects = Array.from({ length: 120 }, (_,i) => ({ type: 'link', text: 'Video ' + i,
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i%12*500, y: Math.floor(i/12)*400 }));
  const response = await fetch(host.url + 'api/agent/call', { method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects } }) });
  assert.equal(response.status, 200, await response.text());
  await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
  await page.reload(); await saved();
  await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120);
  const cdp = await page.context().newCDPSession(page);
  async function sample() {
    await page.waitForTimeout(500);
    const fps = [];
    for (let i = 0; i < 3; i++) fps.push(await pan(page));
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(500);
    return { fps, heap: (await cdp.send('Runtime.getHeapUsage')).usedSize, privateBytes: await privateBytes(page.context().browser()) };
  }
  const closed = await sample();
  await page.route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<canvas width="320" height="180"></canvas><script>const ctx=document.querySelector("canvas").getContext("2d");function tick(t){ctx.clearRect(0,0,320,180);ctx.fillRect(t/10%320,60,30,30);requestAnimationFrame(tick)}tick(0)</script>' }));
  await page.locator('.link-open-live').evaluateAll(buttons => buttons.slice(0,8).forEach(b => b.click()));
  const embeds = page.frameLocator('.link-live-embed iframe');
  await Promise.all(Array.from({ length: 8 }, (_, i) => embeds.nth(i).locator('canvas').waitFor()));
  const open = await sample();
  await page.locator('.link-live-close').evaluateAll(buttons => buttons.forEach(b => b.click()));
  await page.waitForFunction(() => !document.querySelector('.link-live-embed iframe'));
  const reopenedBoard = await sample();
  return { pasteMs, storage, imageRequests: hits.count, assetErrors, closed, open, afterClose: reopenedBoard };
}

const project = await mkdtemp(join(tmpdir(), 'frames-lk8-'));
const hits = { count: 0 };
let host, browser, web;
try {
  const agent = await mentions(project);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const covers = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 630;
    const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(1200,630);
    let seed = 42;
    for (let i = 0; i < pixels.data.length; i++) {
      seed = Math.imul(seed,1664525) + 1013904223 | 0;
      pixels.data[i] = i%4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(pixels,0,0);
    return [0,1,2,3].map(i => { ctx.fillRect(i*100,0,100,100); return canvas.toDataURL('image/jpeg',0.85).split(',')[1]; });
  });
  web = createServer((req,res) => {
    const index = Number(req.url.split('/').pop()) % 4;
    if (req.url.startsWith('/cover/')) {
      hits.count++; res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end(Buffer.from(covers[index], 'base64'));
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<title>Plan</title><meta property="og:image" content="/cover/${index}"><link rel="icon" href="/cover/${index}">`);
    }
  });
  web.listen(0,'127.0.0.1'); await once(web,'listening');
  host = await launch(project, { share: false, noOpen: true, port: 0, links: {
    lookup: async name => name === 'plan.test' ? ['127.0.0.1'] : [], isBlocked: ip => ip !== '127.0.0.1' } });
  const result = await measure(page, project, host, 'http://plan.test:' + web.address().port, hits);
  console.log(JSON.stringify({ node: process.version, chromium: browser.version(), agent, ...result }));
  if (process.argv.includes('--check')) {
    assert(median(result.closed.fps) >= 25 && median(result.open.fps) >= 25, 'Panning below 25 fps');
    assert.deepEqual(result.assetErrors, []);
    assert.equal(result.imageRequests, 7);
  }
} finally {
  await browser?.close(); await host?.stop(); web?.closeAllConnections(); web?.close();
  await rm(project, { recursive: true, force: true });
}
