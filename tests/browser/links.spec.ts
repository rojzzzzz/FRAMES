import { expect, test } from './fixtures';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { cleanup, must, project } from '../helpers';
import { board, center, drag, node, saved, zoomOut } from './canvas';
import { guestContext, joinGuest, startSharedHost } from './shared-host';
import { isBlockedAddress } from '../../src/server/link-preview';

// A 2 x 2 mint picture, so the preview image has real bytes to show.
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGNk+M/wn4EIwESMolGF5AMAaMsDEGyQ3zYAAAAASUVORK5CYII=', 'base64');

/** A web server on this PC standing in for the internet; it counts how often each address is fetched. */
async function website() {
  const hits = new Map<string, number>(), title = { text: 'Q3 roadmap' };
  let port = 0;
  const withCover = (response: ServerResponse) => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<title>Clip</title><meta property="og:image" content="/cover.png">'); };
  const handlers: Record<string, (response: ServerResponse) => void> = {
    '/watch?v=clipnumber1': withCover, '/watch?v=clipnumber2': withCover, '/watch?v=clipnumber3': withCover,
    '/watch?v=Z2d9kRYwPqQ&t=1m30s': response => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(`<html><head>
      <meta property="og:title" content="Painting a Sunset in Layers"><meta property="og:image" content="/cover.png">
      <link itemprop="name" content="Studio North"><meta itemprop="duration" content="PT2M4S">
      <script type="application/ld+json">{"@type":"VideoObject","author":{"name":"Studio North"},"duration":"PT2M4S"}</script>
      </head></html>`); },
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
    await page.goto(host.browserUrl); await saved(page);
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
    await page.goto(host.browserUrl); await saved(page);
    await paste(page, 'just some words'); await expect(links(page)).toHaveCount(0);
    const firstPicture = page.waitForResponse(response => response.url().includes('/api/assets/'));
    await paste(page, site.roadmap);
    expect((await firstPicture).status()).toBe(200);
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
    await page.goto(host.browserUrl); await saved(page);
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
    await page.goto(host.browserUrl); await saved(page);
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
    await page.goto(host.browserUrl); await saved(page);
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
    await page.goto(host.browserUrl); await saved(page);
    await paste(page, site.roadmap);
    await expect(links(page).getByText('Q3 roadmap', { exact: true })).toBeVisible();
    // The cloud is one picture per theme, not an SVG in the card: its gradient stops are read from the picture the card shows.
    await expect(page.locator('.link-cloud svg')).toHaveCount(0);
    const colors = () => page.locator('.link-cloud').first().evaluate(cloud => [...decodeURIComponent(getComputedStyle(cloud, '::before').backgroundImage).matchAll(/stop-color='([^']+)'/g)].map(match => match[1]!));
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await colors()).toEqual(['#ffffff', '#ffffff', '#e3dcff']);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await colors()).toEqual(['#2c2e37', '#2c2e37', '#4a4166']);
    expect(await links(page).locator('.link-face').evaluate(face => getComputedStyle(face).backgroundColor)).toBe('rgb(34, 36, 43)');
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('a YouTube link shows its saved video details and opens the video in the board or on YouTube', async ({ page }) => {
  const site = await website(), folder = await project('YouTube chip '), host = await startSharedHost(folder, site.links);
  const external: string[] = [];
  await page.context().route('https://www.youtube.com/**', route => {
    external.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<p>Video player</p>' });
  });
  try {
    await page.goto(host.browserUrl); await saved(page);
    await paste(page, `http://www.youtube.com:${site.port}/watch?v=Z2d9kRYwPqQ&t=1m30s`);
    const card = links(page), play = card.getByRole('button', { name: 'Play on the board' });
    await expect(card.getByText('Painting a Sunset in Layers')).toBeVisible();
    await expect(card.getByText('Studio North')).toBeVisible();
    await expect(card.getByText('2:04')).toBeVisible();
    await expect(card.getByRole('img', { name: 'YouTube' })).toBeVisible();
    await expect(card.locator('img')).toHaveAttribute('src', /^\/api\/assets\//);
    await page.keyboard.press('Tab');
    await play.focus();
    await expect(play).not.toHaveCSS('box-shadow', 'none');
    for (const control of [play, card.getByRole('button', { name: 'Compact view' }), card.getByRole('link', { name: 'Open on YouTube' })]) {
      await control.hover();
      const hover = await control.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished));
        return getComputedStyle(el).backgroundColor;
      });
      await page.mouse.down();
      await expect(control).not.toHaveCSS('background-color', hover, { timeout: 1500 });
      await page.mouse.move(10, 10);
      await page.mouse.up();
    }
    const poster = (await play.boundingBox())!;
    expect(poster.width / poster.height).toBeCloseTo(16 / 9, 1);
    expect(external).toEqual([]);

    const open = card.getByRole('link', { name: 'Open on YouTube' });
    await expect(open).toHaveAttribute('href', 'https://www.youtube.com/watch?v=Z2d9kRYwPqQ&t=90s');
    await expect(open).toHaveAttribute('target', '_blank');
    await play.click();
    await expect(card.locator('iframe')).toHaveAttribute('src', 'https://www.youtube.com/embed/Z2d9kRYwPqQ?start=90&autoplay=1');
    await expect(card.frameLocator('iframe').getByText('Video player')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Resize right bottom' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Resize live view' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Close live view' }).click();
    await expect(play).toBeFocused();
    await expect(card.getByRole('button', { name: 'Resize right bottom' })).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(card.getByText('Studio North')).toBeVisible();
    await expect(card.getByText('2:04')).toBeVisible();
    await expect(card.locator('iframe')).toHaveCount(0);
    expect(site.hits.get('/watch?v=Z2d9kRYwPqQ&t=1m30s')).toBe(1);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('an older YouTube card uses a branded fallback and can be compacted, moved, resized and expanded', async ({ page }) => {
  const folder = await project('Old YouTube card '), host = await startSharedHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const address = 'https://youtu.be/Z2d9kRYwPqQ?t=4';
    const added = await page.request.post(`${host.url}api/commands`, { headers: host.headers, data: { id: 'seed-youtube', commands: [{ type: 'create', object: {
      id: 'old-video', type: 'link', content: { url: address, text: 'youtu.be', preview: { status: 'unavailable', site: 'youtu.be' } },
      geometry: { x: 300, y: 300, width: 240, height: 264, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' },
    } }] } });
    expect(added.ok()).toBe(true);
    await page.reload(); await saved(page);
    const card = links(page), play = card.getByRole('button', { name: 'Play on the board' });
    const compact = card.getByRole('button', { name: 'Compact view' }), expand = card.getByRole('button', { name: 'Expand view' });
    await expect(card.getByText('YouTube video')).toBeVisible();
    await expect(card.getByRole('img', { name: 'YouTube' })).toBeVisible();
    await expect(card.locator('img, time, iframe')).toHaveCount(0);
    await expect(compact).toBeVisible();
    const height = (await card.boundingBox())!.height;
    await compact.click();
    await expect(expand).toBeFocused();
    await expect.poll(async () => (await card.boundingBox())!.height).toBeLessThan(height / 2);

    const geometry = async () => (await board(page, host.url)).objects[0]!.geometry;
    await saved(page);
    const before = await geometry(), title = (await card.getByText('YouTube video').boundingBox())!;
    const grip = { x: title.x + 10, y: title.y + 8 };
    await drag(page, grip, { x: grip.x + 100, y: grip.y + 20 }); await saved(page);
    await expect(card).toHaveClass(/is-selected/);
    expect((await geometry()).x).toBeGreaterThan(before.x);
    const corner = (await card.getByRole('button', { name: 'Resize right bottom' }).boundingBox())!;
    const start = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
    await drag(page, start, { x: start.x + 30, y: start.y }); await saved(page);
    expect((await geometry()).width).toBeGreaterThan(before.width);

    await page.reload(); await saved(page);
    await expect(expand).toBeVisible();
    const faceColor = () => card.locator('.link-face').evaluate(face => getComputedStyle(face).backgroundColor);
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await faceColor()).toBe('rgb(255, 255, 255)');
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await faceColor()).toBe('rgb(34, 36, 43)');
    await expand.click();
    await expect(compact).toBeFocused();
    const poster = (await play.boundingBox())!;
    expect(poster.width / poster.height).toBeCloseTo(16 / 9, 1);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a live view keeps its page, typed text and focus while the board pans away and back and zooms', async ({ page }) => {
  const site = await website(), folder = await project('Link live pan '), host = await startSharedHost(folder, site.links);
  await page.context().route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<title>embed</title><input aria-label="Note"><script>window.loadId = Math.random()</script>' }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved(page);
    const data = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', address); return data; }, `http://www.youtube.com:${site.port}/watch?v=dQw4w9WgXcQ`);
    await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: 400, clientY: 300 });
    const youtube = links(page), frame = youtube.locator('iframe');
    await youtube.getByRole('button', { name: 'Play on the board' }).click();
    const note = page.frameLocator('iframe').getByRole('textbox', { name: 'Note' });
    await note.click(); await note.pressSequentially('minute 42');
    const inside = await (await frame.elementHandle())!.contentFrame(), loaded = await inside!.evaluate(() => (window as unknown as { loadId: number }).loadId);
    await frame.evaluate(el => el.setAttribute('data-mark', 'same element'));

    // Far enough that the card leaves the screen entirely, then back, then out and in.
    const pane = page.locator('.react-flow__pane');
    await pane.hover({ position: { x: 700, y: 700 } });
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 300);
    await expect(youtube).not.toBeInViewport();
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -300);
    await expect(youtube).toBeInViewport();
    await page.keyboard.down('Control');
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 100);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');

    await expect(frame).toHaveAttribute('data-mark', 'same element');
    expect(await inside!.evaluate(() => (window as unknown as { loadId: number }).loadId)).toBe(loaded);
    await expect(note).toHaveValue('minute 42');
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
    expect(await inside!.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Note');
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('with three or more live views on screen, moving the board rests their pages behind the saved cover without reloading them, and the page in use keeps showing', async ({ page }) => {
  const site = await website(), folder = await project('Link live moving '), host = await startSharedHost(folder, site.links);
  await page.context().route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<title>embed</title><input aria-label="Note"><script>window.loadId = Math.random()</script>' }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved(page);
    for (const [clip, x] of [['number1', 150], ['number2', 700], ['number3', 1250]] as const) {
      const data = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', address); return data; }, `http://www.youtube.com:${site.port}/watch?v=clip${clip}`);
      await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: x, clientY: 300 });
    }
    await expect(links(page)).toHaveCount(3);
    const frames = page.locator('.link-live-embed iframe'), covers = page.locator('.link-live-still');
    for (const card of await links(page).all()) await card.getByRole('button', { name: 'Play on the board' }).click();
    await expect(frames).toHaveCount(3);
    await expect(covers).toHaveCount(3);
    await expect(covers.first()).toHaveJSProperty('complete', true);
    const note = (n: number) => page.frameLocator('.link-live-embed iframe').nth(n).getByRole('textbox', { name: 'Note' });
    const loads = () => Promise.all([0, 1, 2].map(async n => (await (await frames.nth(n).elementHandle())!.contentFrame())!.evaluate(() => (window as unknown as { loadId: number }).loadId)));
    const visibility = () => frames.evaluateAll(all => all.map(frame => getComputedStyle(frame).visibility));
    // A wheel step starts the move and reads the pages in the same task, before the move can end.
    const moving = () => page.evaluate(() => {
      document.querySelector('.react-flow__pane')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 }));
      return [...document.querySelectorAll('.link-live-embed iframe')].map(frame => getComputedStyle(frame).visibility);
    });
    const loaded = await loads();

    // Three on screen: the pages rest while the board moves, then show again.
    expect(await moving()).toEqual(['hidden', 'hidden', 'hidden']);
    await expect(covers.first()).toBeVisible();
    await expect.poll(visibility).toEqual(['visible', 'visible', 'visible']);

    // The page the person is typing in keeps showing; the one they left is hidden and keeps what was typed.
    await note(0).focus(); await page.keyboard.type('first');
    await note(1).focus(); await page.keyboard.type('minute 42');
    expect(await moving()).toEqual(['hidden', 'visible', 'hidden']);
    await expect.poll(visibility).toEqual(['visible', 'visible', 'visible']);
    await expect(note(0)).toHaveValue('first');
    await expect(note(1)).toHaveValue('minute 42');
    expect(await loads()).toEqual(loaded);

    // One or two on screen run on while the board moves.
    await links(page).first().getByRole('button', { name: 'Close live view' }).click();
    expect(await moving()).toEqual(['visible', 'visible']);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('while the board moves, link cards spread over the board share compositor layers instead of one layer each', async ({ page }) => {
  const site = await website(), folder = await project('Link layers '), host = await startSharedHost(folder, site.links);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved(page);
    // Sixteen cards in a grid with gaps between them: the browser keeps chunks of paint that are far apart in separate layers unless something spans them.
    const cards = 16;
    for (let i = 0; i < cards; i++) {
      const data = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', address); return data; }, `http://www.youtube.com:${site.port}/watch?v=clipnumber${i % 3 + 1}`);
      await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: 60 + i % 4 * 350, clientY: 60 + Math.floor(i / 4) * 230 });
    }
    await expect(links(page)).toHaveCount(cards);
    const session = await page.context().newCDPSession(page), counts: number[] = [];
    session.on('LayerTree.layerTreeDidChange', event => { counts.push(event.layers?.length ?? 0); });
    await session.send('LayerTree.enable');
    // The wheel moves the board for a second, one step per frame, the way a person pans.
    const box = await page.evaluate(async () => {
      const pane = document.querySelector('.react-flow__pane')!, frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let i = 0; i < 60; i++) { pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i % 40 < 20 ? 4 : -4 })); await frame(); }
      const style = getComputedStyle(document.querySelector('.react-flow__viewport')!, '::before');
      return { width: parseFloat(style.width), height: parseFloat(style.height) };
    });
    // The box reaches over the cards (four columns 350 px apart, four rows 230 px apart) and 500 px past them on each side, no further: a box far past the board made zooming slow.
    expect(box.width).toBeGreaterThan(2200); expect(box.width).toBeLessThan(2500);
    expect(box.height).toBeGreaterThan(1900); expect(box.height).toBeLessThan(2300);
    // One layer a card, and the board's own, ends at nineteen; with the box the whole board takes ten.
    expect(counts.at(-1)).toBeLessThanOrEqual(cards - 4);
    // When the board stops, the box goes: the browser lays the cards out in layers as it sees fit.
    await expect(page.locator('.react-flow')).not.toHaveAttribute('data-moving-links');
    expect(await page.locator('.react-flow').evaluate(el => el.style.getPropertyValue('--board-span-width'))).toBe('');
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('the box across the board waits while a live page keeps painting, and comes back when the pages rest', async ({ page }) => {
  const site = await website(), folder = await project('Link layers live '), host = await startSharedHost(folder, site.links);
  await page.context().route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>embed</title><input aria-label="Note">' }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.evaluate(() => localStorage.setItem('frames.preferences', JSON.stringify({ wheel: 'pan' })));
    await page.reload(); await saved(page);
    for (const [clip, x] of [['number1', 150], ['number2', 700], ['number3', 1250]] as const) {
      const data = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', address); return data; }, `http://www.youtube.com:${site.port}/watch?v=clip${clip}`);
      await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: x, clientY: 300 });
    }
    await expect(links(page)).toHaveCount(3);
    // A wheel step starts the move and reads the box in the same task, before the move can end.
    const box = () => page.evaluate(() => {
      document.querySelector('.react-flow__pane')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 }));
      return getComputedStyle(document.querySelector('.react-flow__viewport')!, '::before').content !== 'none';
    });
    const settle = () => expect(page.locator('.react-flow')).not.toHaveAttribute('data-moving-links');
    expect(await box()).toBe(true); await settle();
    await links(page).first().getByRole('button', { name: 'Play on the board' }).click();
    await expect(page.locator('.link-live-embed iframe')).toHaveCount(1);
    expect(await box()).toBe(false); await settle();
    // Two painting pages are still more than the box helps with; the third makes them rest.
    await page.getByRole('button', { name: 'Play on the board' }).first().click();
    await expect(page.locator('.link-live-embed iframe')).toHaveCount(2);
    expect(await box()).toBe(false); await settle();
    await page.getByRole('button', { name: 'Play on the board' }).first().click();
    await expect(page.locator('.link-live-embed iframe')).toHaveCount(3);
    expect(await box()).toBe(true);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

test('a video link opens live in the viewer\'s own browser and closes back to the preview, a Google Doc has Open to a new tab and never opens live, and other sites have neither', async ({ page, browser }) => {
  const site = await website(), folder = await project('Link live '), host = await startSharedHost(folder, site.links);
  const guest = await (await guestContext(browser)).newPage();
  for (const context of [page.context(), guest.context()]) await context.route(/^https:\/\/(www\.youtube\.com|docs\.google\.com)\//, route =>
    route.fulfill({ contentType: 'text/html', body: '<title>embed</title><p>The provider\'s own page</p>' }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    for (const [address, x] of [[`http://www.youtube.com:${site.port}/watch?v=dQw4w9WgXcQ`, 200], [`http://docs.google.com:${site.port}/document/d/1Qx/edit`, 800], [site.reachable, 1200]] as const) {
      const data = await page.evaluateHandle(address => { const data = new DataTransfer(); data.setData('text/uri-list', address); return data; }, address);
      await page.locator('.board-surface').dispatchEvent('drop', { dataTransfer: data, clientX: x, clientY: 300 });
    }
    await expect(links(page)).toHaveCount(3);
    const video = links(page).filter({ has: page.getByRole('img', { name: 'YouTube' }) }), doc = links(page).filter({ hasText: 'Google Doc' });
    await expect(video).toHaveCount(1);
    await expect(doc.getByRole('img', { name: 'Needs sign-in' })).toBeVisible();
    await expect(doc.getByRole('button', { name: 'Open live' })).toHaveCount(0);
    const tab = doc.getByRole('button', { name: 'Open', exact: true });
    expect(await tab.evaluate(el => { const s = getComputedStyle(el); return { background: s.backgroundColor, border: s.borderTopWidth, radius: s.borderTopLeftRadius, height: s.height }; }))
      .toEqual({ background: 'rgb(136, 244, 179)', border: '1px', radius: '6px', height: '28px' });
    await expect(links(page).filter({ hasText: 'Acme Docs' }).getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
    await expect(links(page).filter({ hasText: 'Acme Docs' }).getByRole('button', { name: 'Open live' })).toHaveCount(0);
    await saved(page);
    const before = JSON.stringify((await board(page, host.url)).objects);

    const youtube = video, open = youtube.getByRole('button', { name: 'Play on the board' });
    await open.click();
    await expect(youtube.getByRole('button', { name: 'Close live view' })).toBeFocused();
    const frame = youtube.locator('iframe');
    await expect(frame).toHaveAttribute('src', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1');
    await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    await expect(frame).toHaveAttribute('title', 'YouTube video, live');
    await expect(page.frameLocator('iframe').getByText('The provider\'s own page')).toBeVisible();
    expect(await youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth)).toBe(332);
    await expect(open).toHaveCount(0);
    await expect(youtube.getByRole('link', { name: 'Open on YouTube' })).toBeVisible();

    // Only this browser is live: the board holds the same objects, and a guest still sees the preview.
    await saved(page);
    expect(JSON.stringify((await board(page, host.url)).objects)).toBe(before);
    await joinGuest(guest, host.publicUrl, 'Grace');
    await expect(links(guest).filter({ hasText: 'Google Doc' }).getByRole('button', { name: 'Open', exact: true })).toBeVisible();
    await expect(guest.locator('iframe')).toHaveCount(0);

    // The card stays put on hover, resizes by the ordinary corner, and the new size is saved for everyone.
    const width = () => youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth);
    await youtube.hover(); await page.waitForTimeout(400);
    expect(await youtube.locator('.link-lift').evaluate(el => getComputedStyle(el).transform)).toBe('none');
    await youtube.locator('.youtube-text').click();
    const corner = center((await youtube.getByRole('button', { name: 'Resize right bottom' }).boundingBox())!);
    await drag(page, corner, { x: corner.x + 124, y: corner.y + 84 }); await saved(page);
    const resized = await width();
    expect(resized).toBeGreaterThan(400);
    expect((await board(page, host.url)).objects.find(o => String(o.content.url).includes('dQw4w9WgXcQ'))!.geometry.width).toBeCloseTo(resized, 0);
    // The corner also takes the arrow keys, 20 px at a time.
    await youtube.getByRole('button', { name: 'Resize right bottom' }).focus(); await page.keyboard.press('ArrowLeft');
    expect(await width()).toBe(resized - 20);
    await page.keyboard.press('Shift+ArrowRight');
    expect(await width()).toBe(resized + 80);
    await saved(page);
    await youtube.getByRole('button', { name: 'Close live view' }).click();
    await expect(frame).toHaveCount(0);
    await expect(open).toBeVisible();
    await expect(open).toBeFocused();
    await open.click();
    expect(await width()).toBe(resized + 80);
    await page.reload(); await saved(page);
    await open.click();
    expect(await width()).toBe(resized + 80);

    // The Open button sends the viewer's own browser to the Doc's address in a new tab, without a live embed.
    type Spied = { opened: unknown[][] };
    await guest.evaluate(() => { const spied = window as unknown as Spied; spied.opened = []; window.open = (...args: unknown[]) => { spied.opened.push(args); return null; }; });
    await links(guest).filter({ hasText: 'Google Doc' }).getByRole('button', { name: 'Open', exact: true }).click();
    expect(await guest.evaluate(() => (window as unknown as Spied).opened)).toEqual([[`http://docs.google.com:${site.port}/document/d/1Qx/edit`, '_blank', 'noopener,noreferrer']]);
    await expect(guest.locator('iframe')).toHaveCount(0);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});

/** Two links made straight on the board: a YouTube card and a Figma file, each too small to play in without growing. */
async function seedLiveCards(page: Page, url: string, headers: Record<string, string>) {
  const link = (id: string, address: string, text: string, geometry: { x: number; y: number; width: number; height: number }) => ({ type: 'create', object: {
    id, type: 'link', content: { url: address, text, preview: { status: 'unavailable', site: new URL(address).hostname } },
    geometry: { ...geometry, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } });
  const added = await page.request.post(new URL('api/commands', url).href, { headers, data: { id: 'seed-live', commands: [
    link('tube', 'https://youtu.be/Z2d9kRYwPqQ', 'A clip', { x: 100, y: 200, width: 332, height: 254 }),
    link('plan', 'https://www.figma.com/design/abc123/Plan', 'Plan', { x: 470, y: 200, width: 240, height: 300 })] } });
  expect(added.ok()).toBe(true);
  await page.reload(); await saved(page);
}
const embedPage = '<title>embed</title><p>The provider\'s own page</p><script>window.loadId = Math.random()</script>';
const scale = (page: Page) => page.locator('.react-flow__viewport').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
/** The frame the board draws and the card inside it, in screen pixels. */
async function boxes(page: Page, id: string) {
  const frame = (await node(page, id).locator('.canvas-object').boundingBox())!, card = (await node(page, id).locator('.link-face').boundingBox())!;
  return { frame, card };
}
function sameBox(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(a[key] - b[key]), key).toBeLessThanOrEqual(1.5);
}
const geometryOf = async (page: Page, url: string, id: string) => (await board(page, url)).objects.find(o => o.id === id)!.geometry;

test('a live link is one box: its frame, handles and card agree, resizing keeps a video at 16:9, undo restores it, and nothing reloads', async ({ page, browser }) => {
  const folder = await project('Link one box '), host = await startSharedHost(folder);
  const guest = await (await guestContext(browser)).newPage();
  for (const context of [page.context(), guest.context()]) await context.route(/^https:\/\/(www\.youtube\.com|embed\.figma\.com)\//, route => route.fulfill({ contentType: 'text/html', body: embedPage }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await seedLiveCards(page, host.url, host.headers); await zoomOut(page, 3);
    const tube = node(page, 'tube'), plan = node(page, 'plan');
    await tube.getByRole('button', { name: 'Play on the board' }).click();
    await plan.getByRole('button', { name: 'Open live' }).click();
    await expect(page.locator('iframe')).toHaveCount(2);
    const frames = [tube.locator('iframe'), plan.locator('iframe')];
    for (const frame of frames) await frame.evaluate(el => el.setAttribute('data-mark', 'same element'));
    const loadIds = async () => Promise.all(frames.map(async frame => (await (await frame.elementHandle())!.contentFrame())!.evaluate(() => (window as unknown as { loadId: number }).loadId)));
    const loaded = await loadIds();

    // Opening writes nothing; the card plays in place, and the small Figma card opens at its default size.
    expect((await geometryOf(page, host.url, 'plan')).width).toBe(240);
    for (const id of ['tube', 'plan']) { const { frame, card } = await boxes(page, id); sameBox(frame, card); }
    const zoom = await scale(page);
    expect(await plan.locator('.link-live').evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([500, 276]);

    // The selected card carries the frame itself, above its cloud.
    await plan.locator('.link-live-bar strong').click();
    expect(await plan.locator('.link-face').evaluate(el => getComputedStyle(el).outline)).toMatch(/^2px solid/);
    expect(await plan.locator('.canvas-object').evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none');

    // One set of handles for each card, and no second grip.
    await tube.locator('.youtube-text').click();
    await expect(tube.getByRole('button', { name: /^Resize / })).toHaveCount(4);
    await expect(tube.getByRole('button', { name: 'Rotate object' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Resize live view' })).toHaveCount(0);

    // A corner drag follows the pointer, keeps 16:9 under the 67 tall row and the frame on the card.
    const southEast = () => tube.getByRole('button', { name: 'Resize right bottom' });
    const size = () => tube.locator('.link-live').evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
    const before = await size(), start = center((await southEast().boundingBox())!);
    await drag(page, start, { x: start.x + 160 * zoom, y: start.y + 30 * zoom }); await saved(page);
    const grown = await size();
    expect(grown[0]!).toBeGreaterThan(before[0]! + 100);
    expect(Math.abs(grown[1]! - (67 + grown[0]! * 9 / 16))).toBeLessThanOrEqual(1);
    sameBox(...Object.values(await boxes(page, 'tube')) as [never, never]);
    const saved1 = await geometryOf(page, host.url, 'tube');
    expect([saved1.width, saved1.height]).toEqual(grown);

    // The opposite corner stays where it was when the top left corner moves.
    const bottomRight = async () => { const { frame } = await boxes(page, 'tube'); return { x: frame.x + frame.width, y: frame.y + frame.height }; };
    const anchor = await bottomRight(), northWest = center((await tube.getByRole('button', { name: 'Resize left top' }).boundingBox())!);
    await drag(page, northWest, { x: northWest.x + 40 * zoom, y: northWest.y + 90 * zoom }); await saved(page);
    const shrunk = await size();
    expect(shrunk[0]!).toBeLessThan(grown[0]!);
    expect(Math.abs(shrunk[1]! - (67 + shrunk[0]! * 9 / 16))).toBeLessThanOrEqual(1);
    const after = await bottomRight();
    expect(Math.abs(after.x - anchor.x)).toBeLessThanOrEqual(1.5); expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(1.5);

    // Undo puts the whole drag back as one change.
    await page.getByRole('button', { name: 'Undo' }).click(); await saved(page);
    expect(await size()).toEqual(grown);
    await page.getByRole('button', { name: 'Undo' }).click(); await saved(page);
    expect(await size()).toEqual(before);

    // Another embed keeps its own proportions and stops at 320 by 200, and its frame stays on its card.
    await plan.locator('.link-live-bar strong').click();
    const planCorner = center((await plan.getByRole('button', { name: 'Resize right bottom' }).boundingBox())!);
    await drag(page, planCorner, { x: planCorner.x + 120 * zoom, y: planCorner.y - 60 * zoom }); await saved(page);
    const free = await plan.locator('.link-live').evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
    expect(free[0]!).toBeGreaterThan(600); expect(free[1]!).toBeLessThan(276);
    sameBox(...Object.values(await boxes(page, 'plan')) as [never, never]);
    const back = center((await plan.getByRole('button', { name: 'Resize right bottom' }).boundingBox())!);
    await drag(page, back, { x: back.x - 900 * zoom, y: back.y - 900 * zoom }); await saved(page);
    expect(await plan.locator('.link-live').evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([320, 200]);

    // Every page stayed loaded through all of it.
    for (const frame of frames) await expect(frame).toHaveAttribute('data-mark', 'same element');
    expect(await loadIds()).toEqual(loaded);

    // Someone else sees the saved size, on a card that is not live for them.
    await joinGuest(guest, host.publicUrl, 'Grace');
    const saved2 = await geometryOf(page, host.url, 'plan');
    expect([saved2.width, saved2.height]).toEqual([320, 200]);
    expect(await node(guest, 'plan').locator('.canvas-object').evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([320, 200]);
    await expect(guest.locator('iframe')).toHaveCount(0);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a live card that is not in use is dragged from anywhere on it, and a click puts its page back in use', async ({ page }) => {
  const folder = await project('Link cover '), host = await startSharedHost(folder);
  await page.context().route(/^https:\/\/(www\.youtube\.com|embed\.figma\.com)\//, route => route.fulfill({ contentType: 'text/html', body: embedPage }));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await seedLiveCards(page, host.url, host.headers);
    const tube = node(page, 'tube'), cover = tube.locator('.link-live-cover'), frame = tube.locator('iframe');
    await tube.getByRole('button', { name: 'Play on the board' }).click();
    await frame.evaluate(el => el.setAttribute('data-mark', 'same element'));
    const loadId = async () => (await (await frame.elementHandle())!.contentFrame())!.evaluate(() => (window as unknown as { loadId: number }).loadId);
    const loaded = await loadId();

    // Right after opening, the page is in use and takes the pointer.
    await expect(cover).toHaveCount(0);
    await expect(tube.locator('.link-live-embed')).toHaveClass(/nodrag/);
    // A press outside the card ends that, and the cover then carries the whole embed.
    await page.mouse.click(30, 700);
    await expect(cover).toHaveCount(1);
    const embed = (await tube.locator('.link-live-embed').boundingBox())!, covered = (await cover.boundingBox())!;
    sameBox(covered, embed);
    const from = center(covered), zoom = await scale(page), moved = await geometryOf(page, host.url, 'tube');
    await drag(page, from, { x: from.x + 150, y: from.y + 60 }); await saved(page);
    const after = await geometryOf(page, host.url, 'tube');
    // The canvas starts a move a few pixels into the drag.
    expect(Math.abs(after.x - moved.x - 150 / zoom)).toBeLessThan(12); expect(Math.abs(after.y - moved.y - 60 / zoom)).toBeLessThan(12);
    expect(after.x).toBeGreaterThan(moved.x + 50 / zoom);
    expect({ width: after.width, height: after.height }).toEqual({ width: moved.width, height: moved.height });
    await expect(cover).toHaveCount(1);

    // The wheel over a covered page moves the board, not the page.
    const view = () => page.locator('.react-flow__viewport').getAttribute('style');
    const resting = await view(), now = center((await cover.boundingBox())!);
    await page.mouse.move(now.x, now.y); await page.mouse.wheel(0, 240);
    await expect.poll(view).not.toBe(resting);

    // A click without movement puts the page back in use; pressing outside takes it away again.
    const spot = center((await cover.boundingBox())!);
    await page.mouse.click(spot.x, spot.y);
    await expect(cover).toHaveCount(0);
    await expect(tube.locator('.link-live-embed')).toHaveClass(/nodrag/);
    await page.mouse.click(30, 700);
    await expect(cover).toHaveCount(1);

    // The bar still drags the card, and Tab-style focus inside the page also puts it in use.
    await frame.focus();
    await expect(cover).toHaveCount(0);

    await expect(frame).toHaveAttribute('data-mark', 'same element');
    expect(await loadId()).toBe(loaded);
  } finally { await host.stop(); await cleanup(folder); }
});
