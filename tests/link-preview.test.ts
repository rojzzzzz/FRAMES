import { afterEach, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assetPath, type NewAsset } from '../src/domain/board';
import sharp from 'sharp';
import { isBlockedAddress, fetchLinkPreview, type LinkFetchOptions } from '../src/server/link-preview';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
type Handler = (request: IncomingMessage, response: ServerResponse) => void;
let stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops) await stop(); stops = []; });

/** A web server on this PC that records every path it is asked for. */
async function webServer(handler: Handler) {
  const asked: string[] = [];
  const server = createServer((request, response) => { asked.push(request.url ?? ''); handler(request, response); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  stops.push(async () => { server.closeAllConnections(); server.close(); await once(server, 'close'); });
  return { port: (server.address() as { port: number }).port, asked };
}
const page = (body: string) => (_: IncomingMessage, response: ServerResponse) => { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(body); };

/** Names the test hosts resolve to this PC, and lets this PC's own address through; every other address keeps the real guard. */
const local = (hosts: Record<string, string> = {}): LinkFetchOptions => ({
  lookup: async host => [hosts[host] ?? '127.0.0.1'],
  isBlocked: address => address !== '127.0.0.1' && isBlockedAddress(address),
});

async function saving() {
  const folder = await project('Links '), store = await ProjectStore.open(folder);
  stops.push(async () => { await store.idle(); await cleanup(folder); });
  return { store, save: (bytes: Buffer, mediaType: string, name: string) => store.addAsset(bytes, mediaType, name), file: (asset: NewAsset) => readFile(join(folder, '.frames', assetPath(asset))) };
}

it.each([
  '127.0.0.1', '127.8.8.8', '::1', '0.0.0.0', '169.254.169.254', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20', '100.64.0.1', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.5', '::',
  '::7f00:1', '64:ff9b::7f00:1', '64:ff9b::a00:5', '2002:7f00:1::', '2002:c0a8:101::', 'fec0::1', 'ff02::1', '224.0.0.1', '240.0.0.1', '255.255.255.255', '192.0.0.8', '198.18.0.1',
  // Teredo, local-use NAT64 and IPv4-translated addresses: more ways to write an address of this network in IPv6.
  '2001:0:4136:e378:8000:63bf:3fff:fdd2', '64:ff9b:1::7f00:1', '::ffff:0:127.0.0.1', '::ffff:0:a00:5',
  '64:ff9b:1:fffe::7f00:1', '64:ff9b:1:7f00:0:100::', '64:ff9b:1:0:c0:a801:100:0',
])('refuses the loopback, link-local or private address %s', address => { expect(isBlockedAddress(address)).toBe(true); });
it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '172.15.0.1', '192.169.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::', '64:ff9b:1::808:808', '2001:4860:4860::8888'])('allows the public address %s', address => { expect(isBlockedAddress(address)).toBe(false); });

it('saves the title, site, description and image of a public page, and its icon, as board assets', async () => {
  const { port } = await webServer((request, response) => {
    if (request.url === '/cover.png' || request.url === '/icon.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(png); return; }
    page(`<!doctype html><html><head><title>Ignored title</title>
      <meta property="og:title" content="Q3 roadmap"><meta property="og:site_name" content="Acme Docs">
      <meta property="og:description" content="What we ship, and when."><meta property="og:image" content="/cover.png">
      <link rel="icon" href="/icon.png"></head><body>Hello</body></html>`)(request, response);
  });
  const { save, file } = await saving();
  const preview = await fetchLinkPreview(`http://roadmap.test:${port}/plan`, save, local());
  expect(preview).toMatchObject({ text: 'Q3 roadmap', status: 'ready', site: 'Acme Docs', description: 'What we ship, and when.', image: { mediaType: 'image/png' }, icon: { mediaType: 'image/png' } });
  expect(await file(preview.image!)).toEqual(png);
});

/** A 2400 by 1260 JPEG with fine grain, the size of a 2x Open Graph cover. */
async function bigCover() {
  const grain = Buffer.alloc(2400 * 1260 * 3);
  let seed = 3;
  for (let i = 0; i < grain.length; i++) { seed = Math.imul(seed, 1664525) + 1013904223 | 0; grain[i] = 90 + (i / 3 % 2400) / 2400 * 90 + ((seed >>> 24) - 128) * 0.15; }
  return sharp(grain, { raw: { width: 2400, height: 1260, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

it('saves a large cover as a smaller WebP, and an icon as it came', async () => {
  const cover = await bigCover();
  const { port } = await webServer((request, response) => {
    if (request.url === '/cover.jpg') { response.writeHead(200, { 'Content-Type': 'image/jpeg' }); response.end(cover); return; }
    if (request.url === '/icon.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(png); return; }
    page('<title>Plan</title><meta property="og:image" content="/cover.jpg"><link rel="icon" href="/icon.png">')(request, response);
  });
  const { save, file } = await saving();
  const preview = await fetchLinkPreview(`http://plan.test:${port}/`, save, local());
  expect(preview.image?.mediaType).toBe('image/webp');
  const saved = await file(preview.image!);
  expect(saved.length).toBeLessThan(cover.length / 2);
  expect((await sharp(saved).metadata()).width).toBe(1800);
  expect(preview.icon).toMatchObject({ mediaType: 'image/png' });
  expect(await file(preview.icon!)).toEqual(png);
});

it('shows a preview without a cover when the cover is not a real picture', async () => {
  const { port } = await webServer((request, response) => {
    if (request.url === '/cover.jpg') { response.writeHead(200, { 'Content-Type': 'image/jpeg' }); response.end('<html>Not found, but with status 200</html>'); return; }
    page('<title>Plan</title><meta property="og:image" content="/cover.jpg">')(request, response);
  });
  const { save } = await saving();
  const preview = await fetchLinkPreview(`http://plan.test:${port}/`, save, local());
  expect(preview).toEqual({ text: 'Plan', status: 'ready', site: 'plan.test' });
});

it('fetches a shared cover and icon once per preview, including on refresh', async () => {
  const { port, asked } = await webServer((request, response) => {
    if (request.url === '/cover.png') {
      response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(png); return;
    }
    page('<title>Plan</title><meta property="og:image" content="./cover.png"><link rel="icon" href="/cover.png">')(request, response);
  });
  const { save } = await saving();
  for (let i = 0; i < 2; i++) {
    const preview = await fetchLinkPreview(`http://plan.test:${port}/`, save, local());
    expect(preview.image?.id).toBeTruthy();
    expect(preview.icon?.id).toBe(preview.image?.id);
  }
  expect(asked).toEqual(['/', '/cover.png', '/', '/cover.png']);
});

it('reads the channel and duration from the video page through the existing preview fetch', async () => {
  const { port, asked } = await webServer((request, response) => {
    if (request.url === '/cover.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(png); return; }
    page(`<head><meta property="og:title" content="Painting a Sunset in Layers"><meta property="og:image" content="/cover.png">
      <meta itemprop="duration" content="PT1H2M4S"><meta name="author" content="Studio North"></head>`)(request, response);
  });
  const { save } = await saving();
  const address = `/watch?v=Z2d9kRYwPqQ`;
  const video = await fetchLinkPreview(`http://www.youtube.com:${port}${address}`, save, local());
  expect(video).toMatchObject({ text: 'Painting a Sunset in Layers', channel: 'Studio North', durationSeconds: 3724 });
  const ordinary = await fetchLinkPreview(`http://roadmap.test:${port}${address}`, save, local());
  expect(ordinary).not.toHaveProperty('channel');
  expect(ordinary).not.toHaveProperty('durationSeconds');
  expect(asked).toEqual([address, '/cover.png', address, '/cover.png']);
});

it('reads YouTube video details in the body without treating body tags as page metadata', async () => {
  const { port } = await webServer(page(`<head><title>Sunset</title></head><body><div>
    <meta property="og:title" content="Related video"><meta itemprop="duration" content="PT24S">
    <script type="application/ld+json">{"@type":"VideoObject","author":{"name":"Studio North"}}</script>
  </div></body>`));
  const { save } = await saving();
  const video = await fetchLinkPreview(`http://www.youtube.com:${port}/watch?v=Z2d9kRYwPqQ`, save, local());
  expect(video).toMatchObject({ text: 'Sunset', channel: 'Studio North', durationSeconds: 24 });
});

it('saves YouTube oEmbed details when the watch page has no video preview', async () => {
  const { port, asked } = await webServer((request, response) => {
    const path = request.url ?? '';
    if (path === '/cover.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(png); return; }
    if (path.startsWith('/oembed?')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ title: 'Painting a Sunset in Layers', author_name: 'Studio North', thumbnail_url: '/cover.png', html: '<iframe src="https://example.com"></iframe>' }));
      return;
    }
    page('<head><title>YouTube</title></head>')(request, response);
  });
  const { save, file } = await saving();
  const preview = await fetchLinkPreview(`http://www.youtube.com:${port}/watch?v=Z2d9kRYwPqQ&t=7&si=share-token`, save, local());
  expect(preview).toMatchObject({ text: 'Painting a Sunset in Layers', channel: 'Studio North', image: { mediaType: 'image/png' } });
  expect(preview).not.toHaveProperty('durationSeconds');
  expect(await file(preview.image!)).toEqual(png);
  expect(asked).toEqual(['/watch?v=Z2d9kRYwPqQ&t=7&si=share-token', '/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DZ2d9kRYwPqQ&format=json', '/cover.png']);
});

it('falls back to the page title and meta description, and names the site by its host', async () => {
  const { port } = await webServer(page('<html><head><title>  Plain   page </title><meta name="description" content="Just text."></head></html>'));
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://www.plain.test:${port}/`, save, local())).toEqual({ text: 'Plain page', status: 'ready', site: 'plain.test', description: 'Just text.' });
});

it('uses the host as the title of a page without one', async () => {
  const { port } = await webServer(page('<html><head></head><body>x</body></html>'));
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://untitled.test:${port}/`, save, local())).toMatchObject({ text: 'untitled.test', status: 'ready', site: 'untitled.test' });
});

it('shows a private Google Doc as a Google Doc that needs sign-in when it sends the reader to a login page', async () => {
  const { port } = await webServer((request, response) => {
    if (request.url?.startsWith('/document/')) { response.writeHead(302, { Location: `http://accounts.google.com:${port}/ServiceLogin?continue=x` }); response.end(); return; }
    page('<html><head><title>Sign in - Google Accounts</title></head></html>')(request, response);
  });
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://docs.google.com:${port}/document/d/1Qx/edit`, save, local())).toEqual({ text: 'Google Doc', status: 'sign-in', site: 'docs.google.com' });
});

it('shows a page that sends the reader to its own login page as needing sign-in', async () => {
  const { port } = await webServer((request, response) => {
    if (request.url === '/team/plan') { response.writeHead(302, { Location: '/login?next=/team/plan' }); response.end(); return; }
    page('<title>Log in</title>')(request, response);
  });
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://wiki.test:${port}/team/plan`, save, local())).toEqual({ text: 'wiki.test', status: 'sign-in', site: 'wiki.test' });
  expect((await fetchLinkPreview(`http://wiki.test:${port}/login`, save, local())).status).toBe('ready');
});

it('shows a page that answers 401 or 403 as needing sign-in, titled by its host when its kind is not known', async () => {
  const { port } = await webServer((_, response) => { response.writeHead(403); response.end('Forbidden'); });
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://wiki.test:${port}/private`, save, local())).toEqual({ text: 'wiki.test', status: 'sign-in', site: 'wiki.test' });
});

it('leaves a card with the host when the page is missing or the server fails', async () => {
  const { port } = await webServer((_, response) => { response.writeHead(404); response.end('Not found'); });
  const { save } = await saving();
  expect(await fetchLinkPreview(`http://gone.test:${port}/x`, save, local())).toEqual({ text: 'gone.test', status: 'unavailable', site: 'gone.test' });
  expect((await fetchLinkPreview(`http://127.0.0.1:1/`, save, local())).status).toBe('unavailable');
});

it('gives up on a page that does not answer within the time it is given', async () => {
  const { port } = await webServer(() => { /* Never answers. */ });
  const { save } = await saving();
  const started = Date.now();
  expect(await fetchLinkPreview(`http://slow.test:${port}/`, save, { ...local(), timeoutMs: 200 })).toMatchObject({ status: 'unavailable', site: 'slow.test' });
  expect(Date.now() - started).toBeLessThan(2000);
});

it('never connects to a loopback address, however it is written', async () => {
  const { port, asked } = await webServer(page('<html><head><title>Secret admin</title></head></html>'));
  const { save } = await saving();
  for (const address of [`http://127.0.0.1:${port}/admin`, `http://localhost:${port}/admin`, `http://[::1]:${port}/admin`, `http://2130706433:${port}/admin`, `http://[::ffff:127.0.0.1]:${port}/admin`]) {
    const preview = await fetchLinkPreview(address, save);
    expect([address, preview.status]).toEqual([address, 'unavailable']);
    expect(preview.text).not.toBe('Secret admin');
  }
  expect(asked).toEqual([]);
});

it('never connects to a private or link-local address that a name resolves to', async () => {
  const { port, asked } = await webServer(page('<html><head><title>Router</title></head></html>'));
  const { save } = await saving();
  for (const private_ of ['10.0.0.5', '192.168.0.1', '169.254.169.254', 'fe80::1']) {
    const preview = await fetchLinkPreview(`http://intranet.test:${port}/`, save, local({ 'intranet.test': private_ }));
    expect([private_, preview.status]).toEqual([private_, 'unavailable']);
  }
  expect(asked).toEqual([]);
});

it('does not follow a redirect from a public page to a private address', async () => {
  const { port, asked } = await webServer((_, response) => { response.writeHead(302, { Location: `http://internal.test:${port}/secret` }); response.end(); });
  const { save } = await saving();
  const preview = await fetchLinkPreview(`http://public.test:${port}/start`, save, local({ 'internal.test': '10.0.0.5' }));
  expect(preview.status).toBe('unavailable');
  expect(asked).toEqual(['/start']);
});

it('reads no more than a limit of a page that never ends its head, and still shows what it said', async () => {
  const { port } = await webServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }); response.write('<title>Endless</title>');
    const timer = setInterval(() => { response.write('x'.repeat(65536)); }, 1);
    response.on('close', () => { clearInterval(timer); });
  });
  const { save } = await saving();
  const started = Date.now();
  const result = await fetchLinkPreview(`http://endless.test:${port}/`, save, { ...local(), timeoutMs: 5000 });
  expect(result).toMatchObject({ status: 'ready', text: 'Endless' });
  expect(Date.now() - started).toBeLessThan(3000);
});

it('leaves out a preview image larger than the limit', async () => {
  const { port } = await webServer((request, response) => {
    if (request.url === '/big.png') { response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': 9 * 1024 * 1024 }); response.end(Buffer.alloc(9 * 1024 * 1024)); }
    else page('<title>Big</title><meta property="og:image" content="/big.png">')(request, response);
  });
  const { save } = await saving();
  const result = await fetchLinkPreview(`http://big.test:${port}/`, save, local());
  expect(result.status).toBe('ready');
  expect(result.image).toBeUndefined();
});
