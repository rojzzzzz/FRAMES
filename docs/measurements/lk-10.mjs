// Run from the checkout after npm run build. See lk-10.md. Reuses the LK-08 board (120 video links, wheel pan) and its samplers.
// node docs/measurements/lk-10.mjs [--rounds 4] [--check] [--real] [--fix-off] [--embeds 8]
// Local animated fixtures stand in for providers; --real loads public, signed-out YouTube embeds in this throwaway browser profile.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';
import { median, pan, zoom } from './lk-bench.mjs';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const rounds = Number(argument('--rounds') ?? 4), real = process.argv.includes('--real'), OPEN = Number(argument('--embeds') ?? (real ? 4 : 8));
// LK-10 rests live pages while the board moves. This stylesheet undoes it in place, so before and after alternate in one browser on one board.
const BEFORE = '[data-moving-live] .link-live-embed iframe { visibility: visible !important }';
const fixture = animated => '<input aria-label="Note"><canvas width="320" height="180"></canvas><script>window.loadId = Math.random(); window.ticks = 0;' +
  'const ctx = document.querySelector("canvas").getContext("2d"); function tick(t) { window.ticks++; ctx.clearRect(0, 0, 320, 180); ctx.fillRect(t / 10 % 320, 60, 30, 30);' +
  (animated ? ' requestAnimationFrame(tick)' : '') + ' } tick(0)</script>';

const project = await mkdtemp(join(tmpdir(), 'frames-lk10-'));
const mode = { animated: true };
let host, browser;
try {
  // The real-provider run needs the board on localhost: share mode with a stand-in tunnel is how the browser tests get that name accepted.
  host = await launch(project, real ? { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
  } } : { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // LK-15's box across the board is on in this build; --fix-off turns it off in every state, to measure the two builds in turn.
  if (process.argv.includes('--fix-off')) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '[data-spans-links] .react-flow__viewport::before { content: none !important }'; document.head.append(style); }));
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  // YouTube answers "video unavailable" to an embed whose page is on 127.0.0.1, and plays one on localhost.
  await page.goto(real ? host.url.replace('127.0.0.1', 'localhost') : host.url); await saved();
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const call = async (tool, args) => {
    const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
    const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Bench', 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: tool + revision, tool, arguments: { basedOn: revision, ...args } }) });
    assert.equal(response.status, 200, await response.text());
  };
  await call('add_objects', { objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i,
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) });
  await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
  await page.reload(); await saved();
  await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120);
  if (!real) await page.route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: fixture(mode.animated) }));

  const embeds = () => page.frames().filter(f => f !== page.mainFrame());
  // A fresh load fits the whole board to the window, so every state starts from the same view with the first eight cards on screen.
  async function fresh() {
    await page.reload(); await saved();
    await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120);
    await page.waitForFunction(() => { const transform = document.querySelector('.react-flow__viewport').style.transform; return new Promise(resolve => setTimeout(() => resolve(transform === document.querySelector('.react-flow__viewport').style.transform), 300)); });
  }
  async function open(animated) {
    mode.animated = animated;
    await fresh();
    await page.locator('.link-open-live').evaluateAll((buttons, n) => buttons.slice(0, n).forEach(b => b.click()), OPEN);
    assert(await page.locator('.link-open-live, .link-live').evaluateAll(cards => cards.slice(0, 8).every(card => { const box = card.getBoundingClientRect(); return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight; })), 'Cards are off screen');
    if (real) { await page.waitForFunction(n => document.querySelectorAll('.link-live-embed iframe').length === n, OPEN); await page.waitForTimeout(8000); }
    else await Promise.all(Array.from({ length: OPEN }, (_, i) => page.frameLocator('.link-live-embed iframe').nth(i).locator('canvas').waitFor()));
  }
  async function close() {
    await page.locator('.link-live-close').evaluateAll(buttons => buttons.forEach(b => b.click()));
    await page.waitForFunction(() => !document.querySelector('.link-live-embed iframe'));
  }
  const states = { preview: [async () => {}], 'live, animated, before': [() => open(true), BEFORE], 'live, animated': [() => open(true)],
    'live, static, before': [() => open(false), BEFORE], 'live, static': [() => open(false)] };
  const names = Object.keys(states).filter(name => !real || !name.includes('static')), samples = Object.fromEntries(names.map(n => [n, { pan: [], zoom: [] }]));
  // Alternate: each round starts at a different state so a slow minute on this PC is spread over all of them.
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < names.length; i++) {
      const name = names[(round + i) % names.length], [prepare, style] = states[name];
      await prepare();
      if (name === 'preview') await fresh();
      if (style) await page.addStyleTag({ content: style });
      for (let s = 0; s < 2; s++) {
        await page.waitForTimeout(400); samples[name].pan.push(await pan(page, 1500));
        await page.waitForTimeout(400); samples[name].zoom.push(await zoom(page, 1500));
      }
      if (name !== 'preview') await close();
    }
  }
  const summary = Object.fromEntries(Object.entries(samples).filter(([, v]) => v.pan.length).map(([k, v]) => [k, { pan: median(v.pan), zoom: median(v.zoom) }]));

  const result = { node: process.version, chromium: browser.version(), mode: real ? 'real public YouTube embeds, signed out' : 'local fixtures', embeds: OPEN, rounds, samples, summary };
  if (!real) {
    // Playback and state, with the animated fixtures open: the browser stops painting offscreen and hidden frames, and nothing reloads.
    await open(true);
    const total = async () => (await Promise.all(embeds().map(f => f.evaluate(() => window.ticks)))).reduce((a, b) => a + b, 0);
    const perSecond = async during => { const before = await total(), start = Date.now(); await during(); return Math.round(10 * (await total() - before) / ((Date.now() - start) / 1000) / OPEN) / 10; };
    const ticks = { visibleIdle: await perSecond(() => page.waitForTimeout(1500)), panning: await perSecond(() => pan(page, 1500)) };
    const loads = () => Promise.all(embeds().map(f => f.evaluate(() => window.loadId)));
    const K = Math.min(1, OPEN - 1), nodeOf = n => page.locator('.link-live-embed iframe').nth(n);
    await nodeOf(K).evaluate(el => el.setAttribute('data-mark', 'same element'));
    const note = page.frameLocator('.link-live-embed iframe').nth(K).getByRole('textbox', { name: 'Note' });
    await note.focus(); await page.keyboard.type('minute 42');
    const before = await loads();
    const wheel = async (deltaY, ctrlKey = false) => page.evaluate(([deltaY, ctrlKey]) => document.querySelector('.react-flow__pane')
      .dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ctrlKey, clientX: 700, clientY: 450 })), [deltaY, ctrlKey]);
    for (let i = 0; i < 60; i++) { await wheel(200); await page.waitForTimeout(16); }
    await page.waitForTimeout(500);
    ticks.offscreenIdle = await perSecond(() => page.waitForTimeout(1500));
    for (let i = 0; i < 60; i++) { await wheel(-200); await page.waitForTimeout(16); }
    for (let i = 0; i < 20; i++) { await wheel(i < 10 ? -60 : 60, true); await page.waitForTimeout(16); }
    await call('add_objects', { objects: [{ type: 'note', text: 'remote edit', x: 0, y: -300 }] });
    await page.waitForTimeout(800);
    result.ticksPerSecondPerEmbed = ticks;
    result.state = { reloaded: JSON.stringify(await loads()) !== JSON.stringify(before),
      sameElement: await nodeOf(K).getAttribute('data-mark'), typed: await note.inputValue(),
      focusedFrame: await page.evaluate(() => document.activeElement?.tagName), focusedField: await embeds()[K].evaluate(() => document.activeElement?.getAttribute('aria-label')) };
    await close();
  } else {
    // Public videos, signed out, muted: does playback survive the board moving, with the pages resting?
    await open(true);
    const players = () => Promise.all(embeds().filter(f => /youtube\.com\/embed/.test(f.url())).map(f => f.evaluate(() => {
      const video = document.querySelector('video'); return video ? { paused: video.paused, seconds: Math.round(video.currentTime * 10) / 10, decoded: video.getVideoPlaybackQuality().totalVideoFrames } : null; }).catch(() => null)));
    await Promise.all(embeds().filter(f => /youtube\.com\/embed/.test(f.url())).map(f => f.evaluate(() => { const video = document.querySelector('video'); video.muted = true; video.play().catch(() => {}); }).catch(() => {})));
    await page.waitForTimeout(6000);
    const playing = await players();
    for (let i = 0; i < 3; i++) await pan(page, 1500);
    result.players = { playing, afterPanning: await players() };
    await close();
  }
  console.log(JSON.stringify(result));
  if (process.argv.includes('--check') && !real) {
    assert.equal(result.state.reloaded, false);
    assert.equal(result.state.sameElement, 'same element');
    assert.equal(result.state.typed, 'minute 42');
    assert.deepEqual([result.state.focusedFrame, result.state.focusedField], ['IFRAME', 'Note']);
    assert.equal(result.ticksPerSecondPerEmbed.offscreenIdle, 0);
    assert(result.ticksPerSecondPerEmbed.visibleIdle > 20, 'Embeds do not animate at rest');
  }
} finally {
  await browser?.close(); await host?.stop();
  await rm(project, { recursive: true, force: true });
}
