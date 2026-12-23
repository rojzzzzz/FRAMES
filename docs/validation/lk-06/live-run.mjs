// Run after npm run build: node docs/validation/lk-06/live-run.mjs
// Scratch project, its own port, this PC's real Claude Code. The host is stopped and started again to prove the choices survive.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { launch } from '../../../dist/server/host.js';

const here = dirname(fileURLToPath(import.meta.url));
const folder = await mkdtemp(join(tmpdir(), 'frames-lk06-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-lk06-shots-'));
console.log('Screenshots:', shots);
const port = 49993;
const result = { task: 'LK-06', date: new Date().toISOString(), port, folder };
const start = () => launch(folder, { port, noOpen: true });
const dialog = page => page.getByRole('dialog', { name: 'Edit name and icon' });
const open = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  return dialog(page).getByRole('group', { name: 'Claude Code' });
};
const settings = page => page.evaluate(async () => (await (await fetch('/api/agent-settings')).json()).agents.find(agent => agent.id === 'claude-code'));

const browser = await chromium.launch();
let host = await start();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
  const tile = await open(page, host.url);
  await tile.getByRole('switch', { name: 'Enable Claude Code' }).click();
  const connectors = tile.getByRole('group', { name: 'Connectors' }), guests = tile.getByRole('group', { name: 'Guests' });
  const asked = Date.now();
  await connectors.getByRole('button', { name: 'Choose' }).click();
  const list = tile.getByRole('group', { name: 'Choose connectors' });
  await list.getByRole('checkbox').first().waitFor({ timeout: 90_000 });
  result.listSeconds = (Date.now() - asked) / 1000;
  result.listed = await list.locator('label').allInnerTexts();
  await list.getByRole('checkbox', { name: 'Google Docs' }).check();
  await guests.getByRole('button', { name: 'Choose' }).click();
  const guestList = tile.getByRole('group', { name: 'Choose guest connectors' });
  await guestList.getByRole('checkbox', { name: 'Google Docs' }).check();
  result.guestOffered = await guestList.locator('label').allInnerTexts();
  await tile.screenshot({ path: join(shots, 'choose-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await tile.screenshot({ path: join(shots, 'choose-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await dialog(page).waitFor({ state: 'hidden' });
  result.beforeRestart = await settings(page);
  result.connectorsFor = { note: 'saved choice; the host asks connectorsFor for LK-07', file: JSON.parse(await readFile(join(folder, '.frames', 'agents.json'), 'utf8')).agents['claude-code'] };
  await page.close();

  await host.stop();
  host = await start();
  const again = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
  const reopened = await open(again, host.url);
  result.afterRestart = await settings(again);
  await reopened.getByRole('group', { name: 'Choose connectors' }).getByRole('checkbox', { name: 'Google Docs' }).waitFor({ timeout: 90_000 });
  result.afterRestartChecked = await reopened.getByRole('group', { name: 'Choose connectors' }).getByRole('checkbox', { name: 'Google Docs' }).isChecked();
  await reopened.screenshot({ path: join(shots, 'after-restart.png') }).catch(() => {});
  await reopened.getByRole('group', { name: 'Choose connectors' }).screenshot({ path: join(shots, 'after-restart-list.png') });
} finally {
  await browser.close();
  await host.stop();
  await writeFile(join(here, 'live-run.json'), JSON.stringify(result, null, 2) + '\n');
}
console.log(JSON.stringify(result, null, 2));
