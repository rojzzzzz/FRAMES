import { expect, test } from './fixtures';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { cleanup, must, project } from '../helpers';
import { board, drag, node, saved } from './canvas';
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

test('a YouTube link shows its saved video details and opens the video in the board or on YouTube', async ({ page }) => {
  const site = await website(), folder = await project('YouTube chip '), host = await startSharedHost(folder, site.links);
  const external: string[] = [];
  await page.context().route('https://www.youtube.com/**', route => {
    external.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<p>Video player</p>' });
  });
  try {
    await page.goto(host.url); await saved(page);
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
    await expect(card.getByRole('button', { name: 'Resize right bottom' })).toBeHidden();
    await expect(card.getByRole('button', { name: 'Resize live view' })).toBeVisible();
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
    await page.goto(host.url); await saved(page);
    const address = 'https://youtu.be/Z2d9kRYwPqQ?t=4';
    const added = await page.request.post(`${host.url}api/commands`, { data: { id: 'seed-youtube', commands: [{ type: 'create', object: {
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
    await page.goto(host.url); await saved(page);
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
    await page.goto(host.url); await saved(page);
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
    await page.goto(host.url); await saved(page);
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
    await page.goto(host.url); await saved(page);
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
    await page.goto(host.url); await saved(page);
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
    expect((await youtube.locator('.link-live').boundingBox())!.width).toBeCloseTo(496, 0);
    await expect(open).toHaveCount(0);
    await expect(youtube.getByRole('link', { name: 'Open on YouTube' })).toBeVisible();

    // Only this browser is live: the board holds the same objects, and a guest still sees the preview.
    await saved(page);
    expect(JSON.stringify((await board(page, host.url)).objects)).toBe(before);
    await joinGuest(guest, host.publicUrl, 'Grace');
    await expect(links(guest).filter({ hasText: 'Google Doc' }).getByRole('button', { name: 'Open', exact: true })).toBeVisible();
    await expect(guest.locator('iframe')).toHaveCount(0);

    // The card stays put on hover, and resizes by its corner and remembers it.
    await youtube.hover(); await page.waitForTimeout(400);
    expect(await youtube.locator('.link-lift').evaluate(el => getComputedStyle(el).transform)).toBe('none');
    const corner = (await youtube.getByRole('button', { name: 'Resize live view' }).boundingBox())!;
    await page.mouse.move(corner.x + 4, corner.y + 4); await page.mouse.down(); await page.mouse.move(corner.x + 124, corner.y + 84, { steps: 5 }); await page.mouse.up();
    const resized = (await youtube.locator('.link-live').boundingBox())!;
    expect(resized.width).toBeGreaterThan(600);
    // The corner also takes the arrow keys, 20 px at a time.
    const wide = await youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth);
    await youtube.getByRole('button', { name: 'Resize live view' }).focus(); await page.keyboard.press('ArrowLeft');
    expect(await youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth)).toBe(wide - 20);
    await page.keyboard.press('ArrowRight');
    await youtube.getByRole('button', { name: 'Close live view' }).click();
    await expect(frame).toHaveCount(0);
    await expect(open).toBeVisible();
    await expect(open).toBeFocused();
    await open.click();
    expect(await youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth)).toBe(Math.round(resized.width));
    await page.reload(); await saved(page);
    await open.click();
    expect(await youtube.locator('.link-live').evaluate(el => (el as HTMLElement).offsetWidth)).toBe(Math.round(resized.width));

    // The Open button sends the viewer's own browser to the Doc's address in a new tab, without a live embed.
    type Spied = { opened: unknown[][] };
    await guest.evaluate(() => { const spied = window as unknown as Spied; spied.opened = []; window.open = (...args: unknown[]) => { spied.opened.push(args); return null; }; });
    await links(guest).filter({ hasText: 'Google Doc' }).getByRole('button', { name: 'Open', exact: true }).click();
    expect(await guest.evaluate(() => (window as unknown as Spied).opened)).toEqual([[`http://docs.google.com:${site.port}/document/d/1Qx/edit`, '_blank', 'noopener,noreferrer']]);
    await expect(guest.locator('iframe')).toHaveCount(0);
  } finally { await host.stop(); await site.close(); await cleanup(folder); }
});
