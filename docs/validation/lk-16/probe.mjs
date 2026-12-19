// A plain page on a chosen host name embeds public, signed-out videos the way the board does, and a real browser window plays them.
// It finds what YouTube and Vimeo answer to an embed on 127.0.0.1, localhost and [::1], with the page's own referrer settings, without the board in the way.
// node docs/validation/lk-16/probe.mjs [--videos youtube:ID,vimeo:ID] [--channel chrome|msedge] [--hosts 127.0.0.1,localhost,[::1]] [--policies strict-origin-when-cross-origin,origin,no-referrer,unsafe-url,none] [--out probe.json]
// The browser is a new throwaway profile. Nothing is signed into, no consent or CAPTCHA is answered, and a refusal is recorded as it is.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const hosts = argument('--hosts', '127.0.0.1,localhost,[::1]').split(','), policies = argument('--policies', 'strict-origin-when-cross-origin,origin,no-referrer,none').split(',');
const VIDEOS = argument('--videos', 'youtube:dQw4w9WgXcQ,youtube:jNQXAC9IVRw,youtube:aqz-KE-bpKQ,youtube:M7lc1UVf-VE,vimeo:76979871,vimeo:1084537').split(',').map(video => video.split(':'));
const src = ([site, id]) => site === 'youtube' ? `https://www.youtube.com/embed/${id}` : site === 'nocookie' ? `https://www.youtube-nocookie.com/embed/${id}` : `https://player.vimeo.com/video/${id}`;
// The board answers with Referrer-Policy: no-referrer, and its iframes carry referrerpolicy="strict-origin-when-cross-origin" (LK-04).
const page = policy => `<!doctype html><meta charset=utf-8><title>probe</title><body style="margin:0;display:grid;grid-template-columns:repeat(3,480px);gap:8px">${
  VIDEOS.map((video, i) => `<iframe id="v${i}" width="480" height="270" style="border:0" src="${src(video)}" ${policy === 'none' ? '' : `referrerpolicy="${policy}"`} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>`).join('')}`;

async function serve(listenOn) {
  const server = createServer((request, response) => { response.writeHead(200, { 'Content-Type': 'text/html', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }); response.end(page(new URL(request.url, 'http://x').searchParams.get('policy'))); });
  server.listen(0, listenOn); await once(server, 'listening'); return server;
}
const frameState = frame => frame.evaluate(() => {
  const video = document.querySelector('video'), error = document.querySelector('.ytp-error, [class*=error]');
  return { title: document.title, video: !!video, paused: video?.paused, seconds: video ? Math.round(video.currentTime * 10) / 10 : undefined, decoded: video?.getVideoPlaybackQuality?.().totalVideoFrames,
    error: error?.textContent?.trim().slice(0, 120) || undefined, text: document.body?.innerText?.trim().replace(/\s+/g, ' ').slice(0, 140) };
}).catch(error => ({ unreadable: String(error).slice(0, 100) }));

const browser = await chromium.launch({ channel: argument('--channel'), headless: false });
const results = [];
try {
  for (const host of hosts) {
    const server = await serve(host === '[::1]' ? '::1' : '127.0.0.1'), port = server.address().port;
    for (const policy of policies) {
      const context = await browser.newContext({ viewport: { width: 1500, height: 900 } }), tab = await context.newPage();
      await tab.goto(`http://${host}:${port}/?policy=${policy}`); await tab.waitForTimeout(9000);
      const embeds = tab.frames().filter(frame => frame !== tab.mainFrame());
      const before = [];
      for (let i = 0; i < VIDEOS.length; i++) { const element = await tab.$(`#v${i}`), frame = await element.contentFrame(); before.push(await frameState(frame)); }
      // Press play with the mouse in the middle of each page, one after the other, as a person would.
      const after = [];
      for (let i = 0; i < VIDEOS.length; i++) {
        const box = await (await tab.$(`#v${i}`)).boundingBox();
        await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await tab.waitForTimeout(4500);
        after.push(await frameState(await (await tab.$(`#v${i}`)).contentFrame()));
      }
      results.push({ host, policy, referrerSeenByServer: undefined, videos: VIDEOS.map((video, i) => ({ video: video.join(':'), loaded: before[i], afterClick: after[i] })) });
      console.log(host, policy, VIDEOS.map((video, i) => `${video[0][0]}${i}:${after[i].seconds > 0.5 && !after[i].paused ? 'PLAYS' : (before[i].error || before[i].text || before[i].unreadable || 'no video').slice(0, 40)}`).join(' | '));
      await context.close();
    }
    server.close(); server.closeAllConnections();
  }
} finally { await browser.close(); }
if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ browserVersion: null, results }, null, 1));
