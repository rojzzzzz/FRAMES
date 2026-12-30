import { expect, test } from './fixtures';
import { launch } from '../../src/server/host';
import { cleanup, project } from '../helpers';
import { saved } from './canvas';

test('Share copies the current public link and briefly confirms it', async ({ page, context }) => {
  const folder = await project('Share ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (_target, sharing) => {
    sharing.publicOrigin = 'https://board.example.ts.net:8443';
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(host.hostLink()); await saved(page);
    const share = page.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toBeEnabled();
    await share.click();
    await expect(share).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://board.example.ts.net:8443/');
    await expect(share).toHaveText('Share');
  } finally { await host.stop(); await cleanup(folder); }
});

test('Share confirms a copy on a narrow dark board', async ({ page, context }) => {
  const folder = await project('Share mobile ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (_target, sharing) => {
    sharing.publicOrigin = 'https://board.example.ts.net';
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(host.hostLink()); await saved(page);
    await expect(page.getByRole('button', { name: 'Share', exact: true }).locator('span')).toBeHidden();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  } finally { await host.stop(); await cleanup(folder); }
});

test('Share disables during a Funnel interruption and copies the reconnected link', async ({ page, context }) => {
  const folder = await project('Share reconnect ');
  let disconnect: (() => void) | undefined, connection = 0;
  const host = await launch(folder, { noOpen: true, share: true, warn: () => {}, funnel: async (_target, sharing) => {
    sharing.publicOrigin = ++connection === 1 ? 'https://first.example.ts.net' : 'https://second.example.ts.net:8443';
    const closed = new Promise<void>(resolve => { disconnect = () => { sharing.publicOrigin = undefined; resolve(); }; });
    return { publicUrl: sharing.publicOrigin + '/', closed, stop: async () => {} };
  } });
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(host.hostLink()); await saved(page);
    const share = page.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toBeEnabled();
    disconnect!();
    expect((await (await fetch(host.url + 'api/host')).json()).publicUrl).toBeUndefined();
    await expect(share).toBeDisabled();
    await expect(share).toBeEnabled({ timeout: 10000 });
    expect((await (await fetch(host.url + 'api/host')).json()).publicUrl).toBe('https://second.example.ts.net:8443/');
    await share.click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://second.example.ts.net:8443/');
  } finally { await host.stop(); await cleanup(folder); }
});

test('Share reports a clipboard failure and lets the user retry', async ({ page, context }) => {
  const folder = await project('Share clipboard ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (_target, sharing) => {
    sharing.publicOrigin = 'https://board.example.ts.net';
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(host.hostLink()); await saved(page);
    await page.evaluate(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async text => { navigator.clipboard.writeText = write; throw new Error('Clipboard denied'); };
    });
    const share = page.getByRole('button', { name: 'Share', exact: true });
    await share.click();
    await expect(page.getByText('Could not copy the link. Allow clipboard access and try Share again.')).toBeVisible();
    await expect(share).toHaveText('Share');
    await share.click();
    await expect(share).toHaveText('Copied');
  } finally { await host.stop(); await cleanup(folder); }
});
