// Does a click reach a cross-site iframe under each kind of clip? A plain page, headed browser, throwaway profile, real mouse events.
// node docs/validation/lk-16/clip-probe.mjs [--channel chrome|msedge] [--out clip.json]
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const variants = ['', 'border-radius:14px', 'overflow:hidden', 'overflow:hidden;border-radius:14px', 'overflow:hidden;border-radius:14px;isolation:isolate', 'overflow:clip;border-radius:14px', 'clip-path:inset(0 round 14px)', 'overflow:hidden;border-radius:0.5px',
  'overflow:hidden;border-radius:14px;will-change:transform', 'overflow:hidden;border-radius:14px;transform:translateZ(0)', 'overflow:hidden;border-radius:14px;mask:linear-gradient(#000,#000)', 'overflow:hidden;border-radius:14px;contain:paint', '', 'overflow:hidden;border-radius:14px'];
const html = `<!doctype html><body style="margin:0">${variants.map((css, i) => `<div style="position:absolute;left:${(i % 5) * 290}px;top:${Math.floor(i / 5) * 260}px;width:280px;height:200px;${css}"><iframe id="f${i}" src="https://www.youtube.com/embed/aqz-KE-bpKQ" referrerpolicy="strict-origin-when-cross-origin" style="width:280px;height:200px;border:0"></iframe></div>`).join('')}`;
const server = createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(html); }).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const browser = await chromium.launch({ channel: argument('--channel'), headless: false });
const results = [];
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await page.goto('http://127.0.0.1:' + server.address().port + '/'); await page.waitForTimeout(12000);
  for (const [i, css] of variants.entries()) {
    const el = page.locator('#f' + i), b = await el.boundingBox(), f = await (await el.elementHandle()).contentFrame();
    await f.evaluate(() => { window.__d = 0; addEventListener('mousedown', () => window.__d++, true); });
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x - 20, y - 20); await page.mouse.move(x, y); await page.waitForTimeout(150); await page.mouse.click(x, y); await page.waitForTimeout(600);
    const reached = (await f.evaluate(() => window.__d)) > 0; results.push({ css, reached });
    console.log(String(i).padStart(2), css.padEnd(66), reached ? 'click reaches iframe' : 'CLICK LOST');
  }
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ browser: browser.version(), results }, null, 1));
} finally { await browser.close(); server.close(); server.closeAllConnections(); }
