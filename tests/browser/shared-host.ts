import type { Browser, BrowserContextOptions } from '@playwright/test';
import { launch } from '../../src/server/host';

/**
 * A host with a Share link, `localhost` standing in for the public address. The page that opens `url` is the host, who always
 * saves as the Host participant; every other person is a Share-link guest who opens `publicUrl` through `guestPage`.
 */
export async function startSharedHost(folder: string) {
  const running = await launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  return { url: running.url, publicUrl: running.publicUrl!, stop: running.stop };
}

/** A Share-link guest's browser: the Funnel proxy adds forwarding headers to everything it sends. */
export async function guestContext(browser: Browser, options: BrowserContextOptions = {}) {
  return browser.newContext({ ...options, extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7', ...options.extraHTTPHeaders } });
}
export const guestPage = async (browser: Browser) => (await guestContext(browser)).newPage();
