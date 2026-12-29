import { expect, test } from './fixtures';
import { cleanup, project } from '../helpers';
import { guestContext, joinGuest, startSharedHost } from './shared-host';
import { saved } from './canvas';

test('discussion commands and card APIs play both effects in every browser, with still pills for reduced motion', async ({ page, browser }) => {
  const folder = await project('Effects '), host = await startSharedHost(folder);
  const context = await guestContext(browser), peer = await context.newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), joinGuest(peer, host.publicUrl, 'Grace')]);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const message = page.getByRole('combobox', { name: 'Message' });
    await message.fill('/celebrate'); await message.press('Enter');
    for (const target of [page, peer]) {
      await expect(target.locator('.board-effect-pill')).toContainText('Host');
      await expect(target.locator('.board-effect canvas')).toBeVisible();
    }
    await expect(page.getByText('/celebrate', { exact: true })).toHaveCount(0);
    await page.waitForTimeout(10_100);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await peer.emulateMedia({ reducedMotion: 'reduce' });
    await message.fill('/rain'); await message.press('Enter');
    for (const target of [page, peer]) {
      await expect(target.locator('.board-effect-pill')).toHaveText('H🫂Host sends a hug');
      await expect(target.locator('.board-effect canvas')).toHaveCount(0);
    }
    await page.waitForTimeout(10_100);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'Roulette.html', mimeType: 'text/html', buffer: Buffer.from('<button onclick="frames.celebrate()">Win</button><button onclick="frames.rain()">Rain</button>') });
    await saved(page);
    await peer.getByRole('button', { name: 'Run', exact: true }).click();
    await peer.frameLocator('iframe').getByRole('button', { name: 'Win', exact: true }).click();
    for (const target of [page, peer]) await expect(target.locator('.board-effect-pill')).toHaveText('G🎉Grace is celebrating · Roulette.html');
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});

test('rain dims the dark board, drifts its cloud, and leaves controls clickable', async ({ page }) => {
  const folder = await project('Rain '), host = await startSharedHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(host.browserUrl);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const message = page.getByRole('combobox', { name: 'Message' });
    await message.fill('/rain'); await message.press('Enter');
    await expect(page.locator('.board-effect-pill')).toContainText('Host');
    await expect(page.locator('.board-effect canvas')).toBeVisible();
    await expect(page.locator('.board-effect-cloud')).toHaveText('🌧️');
    const cloud = page.locator('.board-effect-cloud');
    await expect.poll(async () => Number(await cloud.evaluate(element => getComputedStyle(element).opacity))).toBeGreaterThan(0.5);
    await message.fill('Still typing');
    await expect(message).toHaveValue('Still typing');
    await page.screenshot({ path: test.info().outputPath('dark-rain.png') });
    await expect(page.locator('.board-effect')).toHaveCount(0, { timeout: 5000 });
  } finally { await host.stop(); await cleanup(folder); }
});
