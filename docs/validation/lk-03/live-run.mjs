// Live check for LK-03: run `npm run build` first, then `node docs/validation/lk-03/live-run.mjs`.
// It starts its own host on a scratch project folder and port, types an address into a note, and records what a click and a double-click do.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const folder = await mkdtemp(join(tmpdir(), 'frames-lk-03-live-')), port = 4803;
const shots = await mkdtemp(join(tmpdir(), 'frames-lk03-shots-'));
console.log('Screenshots:', shots);
const host = spawn(process.execPath, [join(root, 'bin', 'frames.mjs'), folder, '--no-open', '--local', '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => { host.stdout.on('data', chunk => { if (String(chunk).includes('FRAMES http:')) resolve(); }); host.once('exit', code => reject(new Error(`Host exited ${code}`))); });
const url = `http://127.0.0.1:${port}/`, result = { url, runs: [] };
const browser = await chromium.launch();
try {
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, colorScheme });
    await context.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>example.com stand-in</title><h1>Opened in a new tab</h1>' }));
    const page = await context.newPage(), tabs = []; context.on('page', tab => tabs.push(tab));
    await page.goto(url); await page.locator('.board-status').waitFor({ state: 'attached' });
    if (colorScheme === 'light') {
      await page.request.post(url + 'api/commands', { data: { id: 'seed', commands: [
        { type: 'create', object: { id: 'note', type: 'note', content: { text: 'Plan' }, geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } }] } });
      await page.reload();
    }
    const note = page.locator('.react-flow__node[data-id="note"]'); await note.waitFor();
    await page.waitForTimeout(1200);
    if (colorScheme === 'light') {
      // Type the address in the app, as a person does.
      await note.dblclick(); await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('Read https://example.com/docs.'); await page.keyboard.press('Escape');
    }
    const link = note.getByRole('link');
    await link.waitFor();
    await page.screenshot({ path: join(shots, `${colorScheme}-typed.png`) });
    const run = { colorScheme, href: await link.getAttribute('href'), rel: await link.getAttribute('rel'), linkText: await link.textContent() };
    await link.click(); await page.waitForTimeout(900);
    run.openedOnClick = tabs.length === 1 ? tabs[0].url() : `${tabs.length} tabs`;
    await tabs[0]?.screenshot({ path: join(shots, `${colorScheme}-opened-tab.png`) }); await tabs[0]?.close(); tabs.length = 0;
    await link.dblclick(); await page.waitForTimeout(900);
    const field = note.getByRole('textbox', { name: 'Note text' });
    run.doubleClickEdits = await field.evaluate(element => !element.readOnly && document.activeElement === element);
    run.tabsOpenedByDoubleClick = tabs.length;
    await page.screenshot({ path: join(shots, `${colorScheme}-editing.png`) });
    await page.keyboard.press('Escape');
    result.runs.push(run); await context.close();
  }
} finally { await browser.close(); host.kill(); await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
await writeFile(join(here, 'live-result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
