import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { launch } from '../../src/server/host';
import type { LinkFetchOptions } from '../../src/server/link-preview';
import { hostHeaders } from '../helpers';

/**
 * A host with a Share link, `localhost` standing in for the public address. The page that opens `url` is the host, who always
 * saves as the Host participant; every other person is a Share-link guest who opens `publicUrl` through `guestPage`.
 */
export async function startSharedHost(folder: string, links?: LinkFetchOptions, port?: number) {
  const running = await launch(folder, { noOpen: true, share: true, ...(links && { links }), ...(port !== undefined && { port }), funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  return { url: running.url, headers: hostHeaders(running.credential), publicUrl: running.publicUrl!, stop: running.stop,
    /** A host link nothing has opened yet, new each time it is read. */
    get browserUrl() { return running.hostLink(); } };
}

/** A Share-link guest's browser: the Funnel proxy adds forwarding headers to everything it sends. */
export async function guestContext(browser: Browser, options: BrowserContextOptions = {}) {
  return browser.newContext({ ...options, extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7', ...options.extraHTTPHeaders } });
}
export const guestPage = async (browser: Browser) => (await guestContext(browser)).newPage();

/** Opens the Share link and joins as `name` once, as the join menu does, since a guest can save nothing before they have. */
export async function joinGuest(page: Page, publicUrl: string, name = 'Collaborator 1') {
  await page.goto(publicUrl);
  await page.evaluate(async name => {
    // A frame's fetch is not the page's: the pre-join fixture would show this guest on the board before they are on it.
    const frame = document.createElement('iframe'); document.body.append(frame);
    const fetch = frame.contentWindow!.fetch.bind(frame.contentWindow);
    const { id } = await (await fetch(location.origin + '/api/me')).json();
    if ((await (await fetch(location.origin + '/api/board')).json()).participants[id]) return;
    await fetch(location.origin + '/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name }] }) });
  }, name);
  await page.reload();
}
