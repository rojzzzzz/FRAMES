// A plain page, no FRAMES: how much Layerize costs a frame when a script moves a `will-change: transform` parent holding cards, by how many cards and how far apart. See lk-19.md.
// node docs/measurements/lk-19-layerize.mjs [--channel msedge]
import { chromium } from 'playwright-core';

const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const variants = {
  'one card': { count: 1, step: 500 },
  '120 cards inside the page': { count: 120, step: 40 },
  '120 cards over a 6,000 x 4,000 px board': { count: 120, step: 500 },
  '120 cards over the board, placed by left and top': { count: 120, step: 500, leftTop: true },
};
const browser = await chromium.launch({ channel: argument('--channel') });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
for (const [name, { count, step, leftTop }] of Object.entries(variants)) {
  const cards = Array.from({ length: count }, (_, i) => {
    const x = i % 12 * step, y = Math.floor(i / 12) * step * .8, place = leftTop ? `left:${x}px;top:${y}px` : `transform:translate(${x}px,${y}px)`;
    return `<div style="position:absolute;${place};width:240px;height:264px;z-index:1"><div style="width:100%;height:100%;background:#fff;box-shadow:0 14px 26px -14px #888;border-radius:14px;overflow:hidden"><b>Card ${i}</b><p>text</p><svg width=300 height=100><g style="filter:drop-shadow(0 6px 6px #ccc)"><circle cx=50 cy=50 r=30 fill=#eee /></g></svg></div></div>`;
  }).join('');
  await page.setContent(`<body style="margin:0;overflow:hidden"><div id=v style="position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform">${cards}</div></body>`);
  await page.waitForTimeout(500);
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  const frames = await page.evaluate(async () => {
    const view = document.getElementById('v'); let n = 0; const start = performance.now();
    while (performance.now() - start < 1500) { view.style.transform = `translate(${-(n % 40) * 4}px,0px)`; await new Promise(requestAnimationFrame); n++; }
    return n;
  });
  const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents, main = events.find(e => e.name === 'Layerize')?.tid;
  const per = event => events.filter(e => e.ph === 'X' && e.name === event && e.tid === main);
  const ms = event => Math.round(100 * per(event).reduce((sum, e) => sum + (e.tdur ?? e.dur), 0) / 1000 / frames) / 100;
  console.log(name.padEnd(52), 'Layerize', ms('Layerize'), 'ms a frame, Paint', ms('Paint'), 'ms in', Math.round(100 * per('Paint').length / frames), '% of frames');
}
await browser.close();
