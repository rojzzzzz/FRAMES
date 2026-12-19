// Run from the checkout after npm run build.
// node docs/validation/lk-16/board-playback.mjs [--host 127.0.0.1|localhost] [--channel chrome|msedge] [--out board.json]
// A scratch board with public, signed-out videos opens them live in a real, headed browser with a throwaway profile. A real mouse presses play in each,
// then (or, with --keyboard, with the keyboard because a mouse click never reaches the page, see lk-16.md) the board pans away and back and zooms in and out with real wheel events. Each page must keep its playback position, its page and its focus.
// localhost has to be served through the share-mode stand-in the browser tests use (see lk-10.mjs), because the board's own host check only opens 127.0.0.1.
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../../dist/server/host.js';

const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const hostName = argument('--host', '127.0.0.1');
const VIDEOS = argument('--videos', 'https://www.youtube.com/watch?v=jNQXAC9IVRw,https://www.youtube.com/watch?v=aqz-KE-bpKQ,https://www.youtube.com/watch?v=M7lc1UVf-VE,https://vimeo.com/1084537,https://www.youtube.com/watch?v=dQw4w9WgXcQ').split(',');
const project = await mkdtemp(join(tmpdir(), 'frames-lk16-board-'));
let host, browser;
const log = [];
const say = (...parts) => { const line = parts.join(' '); log.push(line); console.log(line); };
try {
  host = await launch(project, hostName === 'localhost' ? { noOpen: true, share: true, links: { lookup: async () => [], isBlocked: () => true }, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
  } } : { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  const url = hostName === 'localhost' ? host.url.replace('127.0.0.1', 'localhost') : host.url;
  browser = await chromium.launch({ channel: argument('--channel'), headless: false });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const navigations = [];
  page.on('framenavigated', frame => { if (frame !== page.mainFrame()) navigations.push(frame.url().slice(0, 60)); });
  const saved = () => page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  await page.goto(url); await saved();
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
  const response = await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'LK-16', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'lk16' + revision, tool: 'add_objects', arguments: { basedOn: revision, objects: VIDEOS.map((link, i) => ({ type: 'link', text: 'Video ' + i, url: link, x: i % 3 * 620, y: Math.floor(i / 3) * 460 })) } }) });
  if (response.status !== 200) throw new Error(await response.text());
  await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
  await page.reload(); await saved();
  // Through the share stand-in the host meets the person at the Join board menu first; join it like a person does.
  const menu = page.getByRole('dialog', { name: 'Join board' });
  if (await menu.isVisible().catch(() => false)) { await menu.getByRole('textbox').first().fill('Probe'); await menu.getByRole('button', { name: /Join board|Next/ }).click(); await page.waitForTimeout(500); }
  await page.waitForFunction(n => document.querySelectorAll('.link-open-live').length === n, VIDEOS.length);
  await page.waitForTimeout(1500);

  const cards = await page.locator('.link-open-live').count();
  for (let i = 0; i < cards; i++) await page.locator('.link-open-live').nth(0).click();
  await page.waitForFunction(n => document.querySelectorAll('.link-live-embed iframe').length === n, cards);
  await page.waitForTimeout(9000);
  const iframe = i => page.locator('.link-live-embed iframe').nth(i);
  const read = async i => {
    const frame = await (await iframe(i).elementHandle()).contentFrame();
    return frame.evaluate(() => { const video = document.querySelector('video'); return { paused: video?.paused, seconds: video ? Math.round(video.currentTime * 10) / 10 : undefined, stamp: window.__lk16 ?? null, text: document.body?.innerText?.trim().replace(/\s+/g, ' ').slice(0, 60) }; }).catch(error => ({ unreadable: String(error).slice(0, 80) }));
  };
  const snapshot = async label => {
    const states = []; for (let i = 0; i < cards; i++) states.push(await read(i));
    const focus = await page.evaluate(() => { const element = document.activeElement; return element ? `${element.tagName}${element.title ? ':' + element.title : ''}` : null; });
    say(label.padEnd(26), 'focus', focus, '|', states.map((s, i) => `#${i} ${s.unreadable ? 'unreadable' : s.seconds === undefined ? 'no video' : (s.paused ? 'paused ' : 'playing ') + s.seconds + ' ' + (s.text ?? '').slice(0, 30)}`).join(' | '));
    return { label, focus, states, iframeNavigations: navigations.length };
  };
  const timeline = [await snapshot('loaded')];
  if (argument('--shots')) await page.screenshot({ path: join(argument('--shots'), `loaded-${hostName}.png`) });

  // Press play in each page with the mouse, as a person would. The page that was clicked last should hold focus.
  for (let i = 0; i < cards; i++) {
    const box = await iframe(i).boundingBox();
    { const f = await (await iframe(i).elementHandle()).contentFrame(); await f.evaluate(() => { window.__downs = 0; addEventListener('mousedown', () => window.__downs++, true); }); }
    const at = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + '.' + e.className : null; }, [box.x + box.width / 2, box.y + box.height / 2]);
    say('click', i, 'at', Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2), 'hits', at);
    if (argument('--keyboard') !== undefined || process.argv.includes('--keyboard')) {
      await iframe(i).focus(); await page.waitForTimeout(300); await page.keyboard.press(VIDEOS[i].includes('vimeo') ? 'Space' : 'k'); await page.waitForTimeout(4500);
      const frame = await (await iframe(i).elementHandle()).contentFrame(); await frame.evaluate(() => { window.__lk16 = Math.random(); }).catch(() => {}); continue;
    }
    await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2 - 20, { steps: 8 }); await page.waitForTimeout(400);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 }); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); await page.waitForTimeout(4500);
    { const f = await (await iframe(i).elementHandle()).contentFrame(); say('  frame saw mousedown', await f.evaluate(() => window.__downs), 'readyState', await f.evaluate(() => document.querySelector('video')?.readyState), 'err', await f.evaluate(() => document.querySelector('video')?.error?.code ?? null)); }
    const frame = await (await iframe(i).elementHandle()).contentFrame(); await frame.evaluate(() => { window.__lk16 = Math.random(); }).catch(() => {});
  }
  await page.waitForTimeout(2000);
  if (argument('--shots')) await page.screenshot({ path: join(argument('--shots'), `played-${hostName}.png`) });
  const played = await snapshot('after clicking play');
  timeline.push(played);
  const navigationsBefore = navigations.length;
  const playing = played.states.map(s => !s.paused && s.seconds > 0.5);

  // A blank spot of the board for the wheel: the strip below the last row.
  const wheel = async (dx, dy, steps, options = {}) => {
    await page.mouse.move(750, 940);
    if (options.control) await page.keyboard.down('Control');
    for (let s = 0; s < steps; s++) { await page.mouse.wheel(dx / steps, dy / steps); await page.waitForTimeout(40); }
    if (options.control) await page.keyboard.up('Control');
    await page.waitForTimeout(900);
  };
  await wheel(0, 0, 1);
  await wheel(2600, 0, 30); timeline.push(await snapshot('panned away right'));
  await wheel(-2600, 0, 30); timeline.push(await snapshot('panned back'));
  await wheel(0, -500, 20, { control: true }); timeline.push(await snapshot('zoomed in'));
  await wheel(0, 500, 20, { control: true }); timeline.push(await snapshot('zoomed back out'));
  await wheel(0, 2200, 30); await wheel(0, -2200, 30); timeline.push(await snapshot('panned down and back'));
  await page.waitForTimeout(3000); timeline.push(await snapshot('after 3 s rest'));
  const keptStamp = timeline.at(-1).states.map((s, i) => s.stamp !== null && s.stamp === played.states[i].stamp);
  const result = {
    host: hostName, browser: browser.version(), videos: VIDEOS, playingAfterClick: playing,
    pagesReloaded: navigations.length - navigationsBefore, keptSamePage: keptStamp,
    positionKept: timeline.at(-1).states.map((s, i) => playing[i] ? s.seconds >= played.states[i].seconds && !s.paused : null),
    timeline, log,
  };
  say('summary', JSON.stringify({ playingAfterClick: playing, pagesReloaded: result.pagesReloaded, keptSamePage: keptStamp, positionKept: result.positionKept }));
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify(result, null, 1));
} finally { await browser?.close(); await host?.stop?.(); await rm(project, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
