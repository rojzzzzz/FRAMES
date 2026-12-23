// Does a mouse click reach a cross-site page inside a live card on the real board? Headed browser, throwaway profile, signed out, nothing real is loaded.
// node docs/validation/lk-18/board-click.mjs [--channel chrome|msedge] [--headless] [--how cdp|playwright] [--zoom-out N] [--variants file.json] [--out file.json]
// Run from a checkout after npm run build. The provider's address is answered by a page of our own, so the frame is cross-site to the board like the real one.
// Each variant is [name, css, script]: the css is added to the board and the script runs in it before the click, so one cause at a time can be taken away.
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../../dist/server/host.js';

const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const how = argument('--how', 'cdp');
const variants = argument('--variants') ? JSON.parse(await readFile(argument('--variants'), 'utf8')) : [['board as it is', '', '']];
export const crossSitePage = `<!doctype html><body style="margin:0;background:#8fd;height:100vh"><button id=b style="position:absolute;inset:0;width:100%;height:100%;font-size:40px">test</button><script>
for (const type of ['mousedown', 'mouseup', 'click', 'pointerdown']) addEventListener(type, e => parent.postMessage({ lk18: type }, '*'), true);</script>`;
const project = await mkdtemp(join(tmpdir(), 'frames-lk18-'));
let host, browser;
const report = [];
try {
  host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel'), headless: process.argv.includes('--headless'), args: process.argv.includes('--gpu') ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : [] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(url => ['www.youtube.com', 'player.vimeo.com'].includes(url.hostname), route => route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: crossSitePage }));
  const seed = await context.newPage(); await seed.goto(host.url); await seed.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  const link = (id, url, x) => ({ type: 'create', object: { id, type: 'link', content: { url, text: id, preview: { status: 'unavailable', site: new URL(url).hostname } },
    geometry: { x, y: 100, width: 332, height: 254, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } });
  const posted = await seed.request.post(`${host.url}api/commands`, { data: { id: 'seed-lk18', commands: [link('film', 'https://vimeo.com/76979871', 100)] } });
  if (!posted.ok()) throw new Error('seed ' + posted.status());
  await seed.close();
  for (const [name, css, script] of variants) {
    const page = await context.newPage();
    const frameSaw = [], parentSaw = []; await page.exposeFunction('lk18Frame', e => frameSaw.push(e)); await page.exposeFunction('lk18Parent', e => parentSaw.push(e));
    await page.addInitScript(() => {
      addEventListener('message', e => { if (e.data?.lk18) window.lk18Frame(e.data.lk18); });
      for (const type of ['mousedown', 'mouseup', 'click']) addEventListener(type, e => window.lk18Parent(type + ':' + (e.target.tagName + '.' + String(e.target.className).split(' ')[0])), true);
    });
    await page.goto(host.url); await page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' }); await page.waitForSelector('.link-open-live');
    const cdp = await context.newCDPSession(page);
    const send = (type, x, y) => how === 'cdp'
      ? cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
      : ({ mouseMoved: () => page.mouse.move(x, y), mousePressed: () => page.mouse.down(), mouseReleased: () => page.mouse.up() })[type]();
    const click = async (x, y) => { await send('mouseMoved', x - 15, y - 10); await send('mouseMoved', x, y); await page.waitForTimeout(150); await send('mousePressed', x, y); await page.waitForTimeout(60); await send('mouseReleased', x, y); };
    // A real press on Open live, as a person does. The card rises when the pointer comes over it, so the button is found again once it has settled.
    const open = page.locator('.link-open-live').first(); let o = await open.boundingBox();
    await send('mouseMoved', o.x + 10, o.y + 10); await page.waitForTimeout(600); o = await open.boundingBox(); await click(o.x + o.width / 2, o.y + o.height / 2);
    // The card rises under the pointer, so a press that began while it moved may need one more try.
    for (let tries = 0; tries < 3 && !(await page.locator('.link-live-embed iframe').count()); tries++) { await page.waitForTimeout(800); o = await open.boundingBox(); await click(o.x + o.width / 2, o.y + o.height / 2); await page.waitForTimeout(800); }
    await page.waitForSelector('.link-live-embed iframe', { timeout: 8000 }); await page.waitForTimeout(1500);
    for (let i = 0; i < Number(argument('--zoom-out', 0)); i++) { await page.locator('.react-flow__controls-zoomout').click(); await page.waitForTimeout(400); }
    // Pressing the zoom control puts the page out of use; one press on the card's cover puts it back, as for a person.
    const cover = page.locator('.link-live-cover');
    if (await cover.count()) { const c = await cover.boundingBox(); await click(c.x + c.width / 2, c.y + c.height / 2); await page.waitForTimeout(600); }
    if (css) await page.addStyleTag({ content: css });
    if (script) await page.evaluate(script);
    await page.waitForTimeout(script ? 1500 : 500);
    const b = await page.locator('iframe').first().boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    const zoom = Number(/scale\(([\d.]+)\)/.exec(await page.locator('.react-flow__viewport').getAttribute('style') ?? '')?.[1] ?? 1);
    const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName : null; }, [x, y]);
    frameSaw.length = 0; parentSaw.length = 0; await click(x, y); await page.waitForTimeout(500);
    const reached = frameSaw.includes('mousedown');
    report.push({ name, zoom, reached, frameSaw: [...frameSaw], parentSaw: [...parentSaw], under });
    console.log(String(name).padEnd(20), 'zoom', zoom.toFixed(2), reached ? 'click reaches frame' : 'CLICK LOST', ' under pointer:', under, ' parent saw:', parentSaw.join(' ') || '-');
    await page.close();
  }
  if (argument('--out')) await writeFile(argument('--out'), JSON.stringify({ browser: browser.version(), channel: argument('--channel') ?? 'chromium', how, report }, null, 1));
} finally { await browser?.close(); await host?.stop?.(); await rm(project, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
