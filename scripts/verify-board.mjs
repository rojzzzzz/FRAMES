// Runs one scenario against a throwaway board in headless Edge: `npm run verify:board -- scenario.mjs`. Needs a build in dist.
// The scenario's default export gets { page, url, send, shot }: the Playwright page on the open board, its address,
// send(...commands) for POST api/commands, and shot(path) for a screenshot. Throwing fails the run.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [file] = process.argv.slice(2);
if (!file) { console.error('Usage: npm run verify:board -- <scenario.mjs>'); process.exit(2); }

const folder = await mkdtemp(join(tmpdir(), 'frames-verify-'));
console.log(`BOARD ${folder}`);
let host, browser;
try {
  const { default: scenario } = await import(pathToFileURL(resolve(file)).href);
  const { launch } = await import('../dist/server/host.js');
  host = await launch(folder, { noOpen: true, share: false });
  const { url } = host;
  // Edge needs the account's real folder even when tests replace USERPROFILE; Playwright still gives it a fresh profile.
  browser = await chromium.launch({ channel: 'msedge', env: { ...process.env, USERPROFILE: userInfo().homedir } });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => console.log(`PAGE ERROR ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log(`CONSOLE ERROR ${message.text()}`); });
  await page.goto(url);
  await page.getByRole('button', { name: 'Select', exact: true }).waitFor();
  const send = async (...commands) => {
    const response = await fetch(`${url}api/commands`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), commands }) });
    return { status: response.status, body: await response.json().catch(() => undefined) };
  };
  const shot = async path => { await page.screenshot({ path }); console.log(`SCREENSHOT ${resolve(path)}`); };
  await scenario({ page, url, send, shot });
  console.log('PASS');
} catch (error) {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.stop();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
