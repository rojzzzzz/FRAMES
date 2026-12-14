import { expect, test } from './fixtures';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { cleanup, must, project } from '../helpers';
import { board, node, saved } from './canvas';
import { guestContext, joinGuest, startSharedHost } from './shared-host';
import { isBlockedAddress } from '../../src/server/link-preview';

// A 2 x 2 mint picture, so the preview image has real bytes to show.
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGNk+M/wn4EIwESMolGF5AMAaMsDEGyQ3zYAAAAASUVORK5CYII=', 'base64');

/** A web server on this PC standing in for the internet; it counts how often each address is fetched. */
async function website() {
  const hits = new Map<string, number>(), title = { text: 'Q3 roadmap' };
  let port = 0;
  const handlers: Record<string, (response: ServerResponse) => void> = {
    '/roadmap': response => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(`<title>${title.text}</title><meta property="og:site_name" content="Acme Docs"><meta property="og:description" content="What ships, and when."><meta property="og:image" content="/cover.png"><link rel="icon" href="/cover.png">`); },
    '/cover.png': response => { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(cover); },
    '/document/d/1Qx/edit': response => { response.writeHead(302, { Location: `http://accounts.google.com:${port}/ServiceLogin` }); response.end(); },
    '/ServiceLogin': response => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<title>Sign in</title>'); },
  };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? '';
    hits.set(path, (hits.get(path) ?? 0) + 1);
    (handlers[path] ?? ((reply: ServerResponse) => { reply.writeHead(404); reply.end(); }))(response);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  port = (server.address() as { port: number }).port;
  // Names stand in for sites: this PC answers for all of them except the one that points into a private network.
  const links = { lookup: async (host: string) => [host === 'intranet.test' ? '10.0.0.5' : '127.0.0.1'], isBlocked: (address: string) => address !== '127.0.0.1' && isBlockedAddress(address) };
  return { port, hits, title, links, roadmap: `http://acme.test:${port}/roadmap`, reachable: `http://127.0.0.1:${port}/roadmap`, close: async () => { server.closeAllConnections(); server.close(); await once(server, 'close'); } };
}

const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Board tools' });
const links = (page: Page) => page.locator('.canvas-object.link');
async function paste(page: Page, text: string) {
  await page.evaluate(text => {
    const data = new DataTransfer(); data.setData('text/plain', text);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test('the Link tool takes an address in a panel, keys included, and places the card at the centre of the view', async ({ page }) => {
  const site = await website(), folder = await project('Link tool '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.url); await saved(page);
    const tool = toolbar(page).getByRole('button', { name: 'Link', exact: true });
    expect(await toolbar(page).getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))).toEqual(
      ['Select', 'Hand', 'Text', 'Section', 'Note', 'Pen', 'Shape', 'Stickers', 'File', 'Link', 'Discussion']);
    await expect(tool).toHaveAttribute('title', 'Link (L)');
    await expect(tool).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.press('l');
    const panel = page.getByRole('dialog', { name: 'Add link' }), field = panel.getByLabel('Link', { exact: true }), add = panel.getByRole('button', { name: 'Add', exact: true });
    await expect(tool).toHaveAttribute('aria-expanded', 'true');
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('placeholder', 'https://');
    await expect(add).toBeDisabled();
    await field.fill('  '); await expect(add).toBeDisabled();
    await field.fill(site.roadmap); await expect(add).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(tool).toBeFocused();
    await expect(links(page)).toHaveCount(0);

    await tool.click(); await field.fill(site.roadmap); await page.keyboard.press('Enter');
    await expect(panel).toHaveCount(0);
    const card = links(page);
    await expect(card.getByText('Q3 roadmap', { exact: true })).toBeVisible();
    await expect(card.getByText('What ships, and when.')).toBeVisible();
    await expect(card.getByText('Acme Docs', { exact: true })).toBeVisible();
    await expect(card.locator('.link-art img')).toHaveJSProperty('complete', true);
    const box = (await card.boundingBox())!;
    const size = page.viewportSize()!;
    expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThan(3);
    expect(Math.abs(box.y + box.height / 2 - size.height / 2)).toBeLessThan(3);

    await tool.click(); await panel.getByLabel('Link', { exact: true }).fill('Add'); await panel.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(/Enter a web address, such as https:\/\/example.com\./);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('pasting or dropping an address adds a card the host fetched once, and a guest sees the saved preview without fetching it', async ({ page, browser }) => {
  const site = await website(), folder = await project('Link paste '), host = await startSharedHost(folder, site.links);
  const guest = await (await guestContext(browser)).newPage();
  try {
    await page.goto(host.url); await saved(page);
    await paste(page, 'just some words'); await expect(links(page)).toHaveCount(0);
    await paste(page, site.roadmap);
    await expect(links(page).getByText('Q3 roadmap', { exact: true })).toBeVisible();
    const dropped = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', `# dragged\r\n${address}\r\n`); return data; }, site.roadmap + '?again');
    await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: dropped, clientX: 300, clientY: 300 });
    await expect(links(page)).toHaveCount(2);
    await saved(page);
    expect(site.hits.get('/roadmap')).toBe(1);
    expect(site.hits.get('/roadmap?again')).toBe(1);

    // The host's own page showed the card before the board was saved, and still ends up showing its picture.
    await expect.poll(() => links(page).first().locator('.link-art img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
    const [first] = (await board(page, host.url)).objects;
    expect(first).toMatchObject({ type: 'link', content: { text: 'Q3 roadmap', url: site.roadmap, preview: { status: 'ready', site: 'Acme Docs', description: 'What ships, and when.' } } });
    await joinGuest(guest, host.publicUrl, 'Grace');
    const seen = links(guest).filter({ hasText: 'Q3 roadmap' }).first();
    await expect(seen.getByText('Acme Docs', { exact: true })).toBeVisible();
    await expect(seen.locator('.link-art img')).toHaveJSProperty('complete', true);
    expect(await seen.locator('.link-art img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
    expect(site.hits.get('/roadmap')).toBe(1);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('a private Google Doc shows as a Google Doc that needs sign-in, and a private-network address is never fetched', async ({ page }) => {
  const site = await website(), folder = await project('Link states '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.url); await saved(page);
    await paste(page, `http://docs.google.com:${site.port}/document/d/1Qx/edit`);
    const doc = links(page).filter({ hasText: 'Google Doc' });
    await expect(doc.getByText('Google Doc', { exact: true })).toBeVisible();
    await expect(doc.getByRole('img', { name: 'Needs sign-in' })).toBeVisible();
    await expect(doc.getByText('docs.google.com', { exact: true })).toBeVisible();

    await paste(page, `http://intranet.test:${site.port}/wiki/onboarding/checklist`);
    const wiki = links(page).filter({ hasText: 'intranet.test' });
    await expect(wiki.getByText('intranet.test', { exact: true })).toBeVisible();
    await expect(wiki.getByText(`http://intranet.test:${site.port}/wiki/onboarding/checklist`)).toBeVisible();
    await expect(wiki.getByRole('img', { name: 'Needs sign-in' })).toHaveCount(0);
    await saved(page);
    expect(site.hits.has('/wiki/onboarding/checklist')).toBe(false);
    expect([...site.hits.keys()].sort()).toEqual(['/ServiceLogin', '/document/d/1Qx/edit']);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('Refresh in the right-click menu fetches the page again, and Open link opens it', async ({ page, context }) => {
  const site = await website(), folder = await project('Link refresh '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.url); await saved(page);
    await paste(page, site.reachable);
    await expect(links(page).getByText('Q3 roadmap', { exact: true })).toBeVisible();
    site.title.text = 'Q4 roadmap';
    await links(page).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Refresh', exact: true }).click();
    await expect(links(page).getByText('Q4 roadmap', { exact: true })).toBeVisible();
    await saved(page);
    expect(site.hits.get('/roadmap')).toBe(2);
    expect(must((await board(page, host.url)).objects[0], 'the card').content.text).toBe('Q4 roadmap');
    const opened = context.waitForEvent('page');
    await links(page).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open link', exact: true }).click();
    expect((await opened).url()).toBe(site.reachable);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('the card rests still on its cloud, rises and bobs on hover, stays down when selected, and only lifts when motion is reduced', async ({ page }) => {
  const site = await website(), folder = await project('Link cloud '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.url); await saved(page);
    await paste(page, site.roadmap);
    const card = links(page), lift = card.locator('.link-lift');
    await expect(card.getByText('Q3 roadmap', { exact: true })).toBeVisible();
    await page.mouse.click(5, 300); // Clear the selection a new card has.
    await page.mouse.move(5, 300);
    const rise = () => lift.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m42);
    expect(await rise()).toBe(0);
    await card.hover();
    await expect.poll(rise).toBeLessThanOrEqual(-10);
    expect(await lift.evaluate(element => getComputedStyle(element).animationName)).toBe('link-bob');
    await card.click({ position: { x: 100, y: 60 } });
    await expect(card).toHaveClass(/is-selected/);
    await expect.poll(rise).toBe(0);

    await page.mouse.click(5, 300); await page.emulateMedia({ reducedMotion: 'reduce' });
    await card.hover();
    await expect.poll(rise).toBe(-6);
    expect(await lift.evaluate(element => getComputedStyle(element).animationName)).toBe('none');
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('the cloud and card follow the theme: a white cloud in light mode, a dark grey cloud with a lilac edge in dark', async ({ page }) => {
  const site = await website(), folder = await project('Link theme '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.url); await saved(page);
    await paste(page, site.roadmap);
    await expect(links(page).getByText('Q3 roadmap', { exact: true })).toBeVisible();
    const colors = () => page.locator('.link-cloud stop').evaluateAll(stops => stops.map(stop => getComputedStyle(stop).stopColor));
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await colors()).toEqual(['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(227, 220, 255)']);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await colors()).toEqual(['rgb(44, 46, 55)', 'rgb(44, 46, 55)', 'rgb(74, 65, 102)']);
    expect(await links(page).locator('.link-face').evaluate(face => getComputedStyle(face).backgroundColor)).toBe('rgb(34, 36, 43)');
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});
