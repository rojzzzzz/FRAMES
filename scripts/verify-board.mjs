// Runs one scenario against a throwaway board in headless Edge: `npm run verify:board -- scenario.mjs`. Needs a build in dist.
// The scenario gets { page, url, project, send, shot }: the open board, its address and temporary project,
// send(...commands) for POST api/commands, and shot(path) for a screenshot. Throwing, a page error, Ctrl+C or running past the deadline fails the run.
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
const fail = error => { console.error(error instanceof Error ? error.stack : error); process.exitCode = 1; };
const deadline = Number(process.env.FRAMES_VERIFY_TIMEOUT_MS ?? 60_000);
const stopped = new Promise((_, reject) => {
  process.once('SIGINT', () => reject(new Error('Interrupted.')));
  process.once('SIGTERM', () => reject(new Error('Interrupted.')));
});
stopped.catch(() => { /* reported through the race with the scenario */ });
let timer;
try {
  const { default: scenario } = await import(pathToFileURL(resolve(file)).href);
  const { launch } = await import('../dist/server/host.js');
  host = await launch(folder, { noOpen: true, share: false });
  const { url } = host;
  // Edge needs the account's real folder even when tests replace USERPROFILE; Playwright still gives it a fresh profile.
  browser = await chromium.launch({ channel: 'msedge', env: { ...process.env, USERPROFILE: userInfo().homedir } });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => { console.log(`PAGE ERROR ${error.message}`); process.exitCode = 1; });
  page.on('console', message => { if (message.type() === 'error') console.log(`CONSOLE ERROR ${message.text()}`); });
  await page.goto(host.browserUrl);
  await page.getByRole('button', { name: 'Select', exact: true }).waitFor();
  const send = async (...commands) => {
    const response = await fetch(`${url}api/commands`, { method: 'POST', headers: { 'X-Frames-Host': new URLSearchParams(new URL(host.browserUrl).hash.slice(1)).get('host'), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), commands }) });
    return { status: response.status, body: await response.json().catch(() => undefined) };
  };
  const shot = async path => { await page.screenshot({ path }); console.log(`SCREENSHOT ${resolve(path)}`); };
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`The scenario did not finish in ${deadline / 1000} seconds.`)), deadline); });
  await Promise.race([scenario({ page, url, project: folder, send, shot }), late, stopped]);
} catch (error) { fail(error); }
clearTimeout(timer);
// Every step runs even when an earlier one fails, so no host, browser or folder is left behind.
for (const step of [() => browser?.close(), () => host?.stop(), () => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })]) {
  try { await step(); } catch (error) { fail(error); }
}
if (!process.exitCode) console.log('PASS');
process.exit();
