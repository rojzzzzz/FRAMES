// Run from the checkout after npm run build. Counts the compositor layers (DevTools protocol) of the LK-08 board at rest and while it moves, with and without the LK-15 box,
// and of a page of 120 plain boxes inside a `will-change` parent, to show the browser's rule is not about cards.
// node docs/measurements/lk-15-layers.mjs [--channel msedge]
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { launch } from '../../dist/server/host.js';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const project = await mkdtemp(join(tmpdir(), 'frames-lk15-layers-'));
let host, browser;
try {
  host = await launch(project, { share: false, noOpen: true, port: 0, links: { lookup: async () => [], isBlocked: () => true } });
  browser = await chromium.launch({ channel: argument('--channel') });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const cdp = await page.context().newCDPSession(page);
  let latest = []; cdp.on('LayerTree.layerTreeDidChange', event => { latest = event.layers ?? latest; if (process.env.LK15_DEBUG) console.error('layers event', event.layers?.length); });
  // The protocol's layer events stop at a navigation, so each page turns them on again.
  const watch = async () => { await cdp.send('LayerTree.disable'); await cdp.send('LayerTree.enable'); };
  const count = async () => { await page.waitForTimeout(1200); return latest.length; };
  // The browser reports the layers when they change, so each state first changes something.
  const nudge = () => page.evaluate(() => { document.querySelector('.react-flow__viewport').style.marginLeft = Math.random() * 3 + 'px'; });

  await page.goto(host.url); await page.waitForSelector('.board-status[data-state=saved]', { state: 'attached' });
  const secret = (await readFile(join(project, '.frames', 'agent-secret'), 'utf8')).trim();
  const { revision } = JSON.parse(await readFile(join(project, '.frames', 'board.json')));
  await fetch(host.url + 'api/agent/call', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'X-Frames-Agent': 'Layers', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'seed', tool: 'add_objects', arguments: { basedOn: revision, objects: Array.from({ length: 120 }, (_, i) => ({ type: 'link', text: 'Video ' + i,
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', x: i % 12 * 500, y: Math.floor(i / 12) * 400 })) } }) });
  await page.reload(); await page.waitForFunction(() => document.querySelectorAll('.link-open-live').length === 120); await page.waitForTimeout(1000); await watch();
  await watch(); await nudge(); await count(); await page.waitForTimeout(500); await nudge();
  const board = { rest: await count() };
  // The state of a move, set by hand: the viewport hint, and the box with the extent the board gives it.
  const moving = (box) => page.evaluate(box => {
    const surface = document.querySelector('.react-flow'); surface.setAttribute('data-moving-links', '');
    surface.toggleAttribute('data-spans-links', box);
    for (const [name, value] of Object.entries({ x: '-500px', y: '-500px', width: '7000px', height: '5000px' })) surface.style.setProperty('--board-span-' + name, value);
    document.querySelector('.react-flow__viewport').style.marginLeft = Math.random() + 'px';
  }, box);
  await moving(false); board.movingWithoutBox = await count();
  await moving(true); board.movingWithBox = await count();

  // 120 plain boxes spread out, in a parent with will-change, with and without a box across them.
  const synthetic = {};
  for (const [name, box] of [['withoutBox', ''], ['withBox', '<div style="position:absolute;left:0;top:0;width:6000px;height:4000px;pointer-events:none"></div>']]) {
    latest = [];
    await page.setContent(`<body style="margin:0"><div id=v style="position:absolute;transform:translate(0,0) scale(.5);transform-origin:0 0;will-change:transform">${box}${Array.from({ length: 120 }, (_, i) =>
      `<div style="position:absolute;left:${i % 12 * 500}px;top:${Math.floor(i / 12) * 400}px;width:240px;height:264px"><div style="width:100%;height:100%;background:#fff"><b>box ${i}</b></div></div>`).join('')}</div>`);
    await watch(); await page.waitForTimeout(500); await page.evaluate(() => { document.getElementById('v').style.marginLeft = '1px'; }); synthetic[name] = await count();
  }
  console.log(JSON.stringify({ chromium: browser.version(), cardsOnBoard: 120, layers: board, syntheticBoxes: synthetic }, null, 1));
} finally {
  await browser?.close(); await host?.stop();
  await rm(project, { recursive: true, force: true });
}
