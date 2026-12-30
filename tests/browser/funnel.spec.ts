import { test, expect, preJoin } from './fixtures';
import { chromium } from '@playwright/test';
import { launch } from '../../src/server/host';
import { cleanup, project } from '../helpers';

test.skip(!process.env['FRAMES_TEST_FUNNEL'], 'Requires a signed-in Funnel-capable host.');
test('public Funnel participants edit, poll over time, disconnect and recover after host restart', async () => {
  test.setTimeout(180000);
  const folder = await project('Funnel ');
  let host = await launch(folder, { noOpen: true, share: true });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    expect(host.publicUrl).toBeTruthy();
    const publicUrl = host.publicUrl!;
    const hostname = new URL(publicUrl).hostname;
    // Public DNS bypasses the host tailnet's direct MagicDNS route.
    let ip = '';
    await expect.poll(async () => {
      const dns = await (await fetch(`https://cloudflare-dns.com/dns-query?name=${hostname}&type=A`, { headers: { Accept: 'application/dns-json' } })).json() as { Answer?: { type: number; data: string }[] };
      ip = dns.Answer?.find(answer => answer.type === 1 && !answer.data.startsWith('100.'))?.data ?? '';
      return Boolean(ip);
    }, { timeout: 30000 }).toBe(true);
    browser = await chromium.launch({ channel: 'msedge', args: [`--host-resolver-rules=MAP ${hostname} ${ip}`, '--no-proxy-server'] });
    const remote = await browser.newPage(), local = await browser.newPage();
    for (const page of [remote, local]) await page.context().addInitScript(preJoin);
    await local.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await local.goto(host.hostLink());
    await local.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(local.getByText('Copied', { exact: true })).toBeVisible();
    const copiedUrl = await local.evaluate(() => navigator.clipboard.readText());
    expect(copiedUrl).toBe(publicUrl);
    await remote.goto(copiedUrl);
    await expect(remote.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    await remote.getByRole('button', { name: 'Note', exact: true }).click();
    await remote.locator('.react-flow__node.selected').getByRole('textbox', { name: 'Note text' }).fill('Through public Funnel');
    await expect(remote.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    await expect(local.getByRole('textbox', { name: 'Note text' })).toHaveValue('Through public Funnel');
    // A sustained sequence exercises fresh poll requests rather than a persistent socket.
    const until = Date.now() + 60000;
    while (Date.now() < until) {
      const status = await remote.evaluate(async () => (await fetch('/api/board')).status); expect(status).toBe(200);
      await expect(remote.locator('.board-status')).toHaveAttribute('data-state', 'saved');
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    expect((await remote.request.get(publicUrl + '.frames/agent-secret')).status()).toBe(404);
    expect((await remote.request.get(publicUrl + 'api/agent/tools')).status()).toBe(403);
    await host.stop();
    await expect(remote.locator('.board-status')).toHaveText('Disconnected', { timeout: 15000 });
    host = await launch(folder, { noOpen: true, share: true });
    expect(host.publicUrl).toBe(publicUrl);
    await expect(remote.locator('.board-status')).toHaveAttribute('data-state', 'saved', { timeout: 20000 });
    await expect(remote.getByRole('textbox', { name: 'Note text' })).toHaveValue('Through public Funnel');
  } finally { await browser?.close(); await host.stop(); await cleanup(folder); }
});
