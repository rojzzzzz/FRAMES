// Live check: a scratch host on port 49991 (not the user's host), a made-up Google Doc, a YouTube link and an unlisted site.
// It imports playwright-core and writes cards.png to a %TEMP% folder it prints: copy it to the repository root and run it there.
import { chromium } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = mkdtempSync(join(tmpdir(), 'gopen-shots-')) + '/';
console.log('Screenshots:', out);
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'gopen-')), { viewport: { width: 1440, height: 900 } });
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto('http://127.0.0.1:49991/');
await page.waitForSelector('.board-surface');
const drop = async (address, x) => {
  const data = await page.evaluateHandle(a => { const d = new DataTransfer(); d.setData('text/uri-list', a); return d; }, address);
  await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: x, clientY: 330 });
};
await drop('https://www.youtube.com/watch?v=jNQXAC9IVRw', 330);
await drop('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/edit', 800);
await drop('https://example.com/', 1180);
await page.waitForTimeout(6000);
await page.screenshot({ path: out + 'cards.png' });
const cards = page.locator('.canvas-object.link');
const count = (card, name) => cards.filter({ hasText: card }).getByRole('button', { name, exact: true }).count();
console.log(JSON.stringify({ cards: await cards.count(),
  doc: { open: await count('docs.google.com', 'Open'), live: await count('docs.google.com', 'Open live') },
  youtube: { open: await count('youtube', 'Open'), live: await count('youtube', 'Open live') },
  example: { open: await count('example.com', 'Open'), live: await count('example.com', 'Open live') } }));
const popup = ctx.waitForEvent('page');
await cards.filter({ hasText: 'docs.google.com' }).getByRole('button', { name: 'Open', exact: true }).click();
const tab = await popup;
console.log('new tab', tab.url(), 'iframes on board', await page.locator('iframe').count());
await tab.waitForTimeout(1500); console.log('new tab after load', tab.url());
await ctx.close();
