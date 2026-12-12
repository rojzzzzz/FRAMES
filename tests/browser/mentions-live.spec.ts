import { test, expect, preJoin } from './fixtures';
import { chromium, type Page } from '@playwright/test';
import { launch } from '../../src/server/host';
import { cleanup, enableAgents, project } from '../helpers';
import { menuItem } from './canvas';

// Uses the host's Claude Code and Codex logins and publishes a Funnel link for the test's lifetime.
test.skip(!process.env['FRAMES_TEST_FUNNEL'] || !process.env['FRAMES_LIVE_MENTIONS'], 'Requires a signed-in Funnel host, Claude Code and Codex.');
test('a remote guest mentions both real agents through the public link and sees their work', async () => {
  test.setTimeout(30 * 60_000);
  const folder = await project('Live mentions ');
  await enableAgents(folder, 'claude-code', 'codex');
  const host = await launch(folder, { noOpen: true, share: true });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    expect(host.publicUrl).toBeTruthy();
    const publicUrl = host.publicUrl!, hostname = new URL(publicUrl).hostname;
    // Public DNS bypasses the host tailnet's direct MagicDNS route, as a teammate outside the tailnet would.
    let ip = '';
    await expect.poll(async () => {
      const dns = await (await fetch(`https://cloudflare-dns.com/dns-query?name=${hostname}&type=A`, { headers: { Accept: 'application/dns-json' } })).json() as { Answer?: { type: number; data: string }[] };
      ip = dns.Answer?.find(answer => answer.type === 1 && !answer.data.startsWith('100.'))?.data ?? '';
      return Boolean(ip);
    }, { timeout: 30000 }).toBe(true);
    browser = await chromium.launch({ channel: 'msedge', args: [`--host-resolver-rules=MAP ${hostname} ${ip}`, '--no-proxy-server'] });
    const guest = await browser.newPage();
    await guest.context().addInitScript(preJoin);
    await guest.goto(publicUrl);
    await guest.getByRole('button', { name: 'Note', exact: true }).click();
    const note = guest.locator('.react-flow__node.selected');
    await note.getByRole('textbox', { name: 'Note text' }).fill('Launch plan: beta on Friday, no rollback plan yet');
    await guest.keyboard.press('Escape');
    await menuItem(guest, note, 'Discuss');
    for (const agent of ['Claude Code', 'Codex']) {
      const text = 'Add one note next to this plan naming the biggest risk, then reply in one sentence.';
      await ask(guest, agent, text);
      const request = guest.getByRole('complementary', { name: 'Discussion' }).getByRole('article').filter({ hasText: `@${agent}` });
      await expect(request).toContainText('Completed', { timeout: 11 * 60_000 });
    }
    await expect(guest.getByRole('button', { name: 'Agent request' })).toHaveCount(0);
  } finally {
    await browser?.close();
    await host.stop();
    await cleanup(folder);
  }
});

async function ask(page: Page, agent: string, text: string) {
  const panel = page.getByRole('complementary', { name: 'Discussion' }), field = panel.getByRole('combobox', { name: 'Message' });
  await field.pressSequentially('@' + agent.slice(0, 3));
  await panel.getByRole('option', { name: agent }).click();
  await field.pressSequentially(' ' + text);
  await field.press('Enter');
}
