// A new guest is still choosing who they are: the canvas behind the Join board menu must not react to keys or paste.
import { expect, test } from '@playwright/test';
import { cleanup, project } from '../helpers';
import { guestContext, startSharedHost } from './shared-host';
import { board } from './canvas';

test('shortcut keys and paste create no objects and no participants before Join board', async ({ browser }) => {
  const folder = await project('Join blocks canvas '), host = await startSharedHost(folder);
  const context = await guestContext(browser), page = await context.newPage();
  try {
    await page.goto(host.publicUrl);
    const menu = page.getByRole('dialog', { name: 'Join board' });
    await expect(menu).toBeVisible();
    const before = await board(page, host.url);
    const change = menu.getByRole('button', { name: 'Change icon' });
    await change.focus();
    for (const key of ['n', 't', 's', 'p', 'r', 'e', 'f', 'd', 'h', 'v', 'Control+d', 'Control+a', 'Delete', 'Backspace', 'Control+s', '?']) await page.keyboard.press(key);
    // A picture pasted while the menu is open, from the focused button and from the page itself.
    await page.evaluate(() => {
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      for (const target of [document.activeElement!, document.body]) {
        const data = new DataTransfer(); data.items.add(new File([bytes], 'x.png', { type: 'image/png' }));
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }
    });
    await page.waitForTimeout(500);
    await expect(menu).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    const after = await board(page, host.url);
    expect(after.objects).toHaveLength(0);
    expect(after.participants).toEqual(before.participants);
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});
