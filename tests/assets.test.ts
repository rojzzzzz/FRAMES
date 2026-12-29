import { afterAll, beforeAll, expect, it } from 'vitest';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, cleanup, object, project } from './helpers';

let folder: string, origin: string, server: ReturnType<typeof createBoardServer>;
async function serve() {
  server = createBoardServer(await ProjectStore.open(folder), 'test-host', join(folder, 'missing-client'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function stop() { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; }
beforeAll(async () => { folder = await project('Assets '); await serve(); });
afterAll(async () => { if (server.listening) await stop(); await cleanup(folder); });

const upload = (bytes: Uint8Array<ArrayBuffer>, type: string, name = 'diagram.png') =>
  fetch(origin + '/api/assets', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': type, 'X-Frames-Asset-Name': encodeURIComponent(name) }, body: new Blob([bytes]) });
const save = (commands: unknown[]) =>
  fetch(origin + '/api/commands', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), commands }) });
// Bytes that line-ending or text conversion would change.
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x0a, 0x0d, 0x0a, 0xff, 0xfe, 0x7f]);

it('stores uploaded image bytes unchanged and serves them by stable identity after reopening', async () => {
  const response = await upload(png, 'image/png', 'C:\\Users\\someone\\Desktop\\diagram.png');
  expect(response.status).toBe(201);
  const asset = await response.json(), sha = createHash('sha256').update(png).digest('hex');
  expect(asset).toEqual({ id: sha, mediaType: 'image/png', size: png.length, name: 'diagram.png' });
  expect(new Uint8Array(await readFile(join(folder, '.frames', 'assets', `${sha}.png`)))).toEqual(png);
  expect((await upload(png, 'image/png')).status).toBe(201);
  const saved = await save([{ type: 'asset', asset }, { type: 'create', object: { ...object('image', 'image'), content: { text: '', assetId: sha } } }]);
  expect(saved.status).toBe(200);
  expect((await saved.json()).assets[sha].path).toBe(`assets/${sha}.png`);
  await stop(); await serve();
  const served = await fetch(`${origin}/api/assets/${sha}`);
  expect(served.status).toBe(200); expect(served.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
});
it('rejects unsupported uploads and registrations for image files the host does not hold', async () => {
  expect((await upload(new TextEncoder().encode('<report>'), 'application/xml')).status).toBe(415);
  expect((await upload(new Uint8Array(0), 'image/png')).status).toBe(400);
  expect((await upload(new Uint8Array(25_000_001), 'image/png')).status).toBe(413);
  const missing = await save([{ type: 'asset', asset: { id: 'c'.repeat(64), mediaType: 'image/png', size: 4, name: 'gone.png' } }]);
  expect(missing.status).toBe(400); expect((await missing.json()).error).toContain('Add the file again');
  expect((await fetch(`${origin}/api/assets/${'d'.repeat(64)}`)).status).toBe(404);
  expect((await fetch(`${origin}/api/assets/..%2Fboard.json`)).status).toBe(404);
});
it('serves SVG images without letting them run as pages', async () => {
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>\r\n');
  const asset = await (await upload(svg, 'image/svg+xml', 'logo.svg')).json();
  expect((await fetch(`${origin}/api/assets/${asset.id}`)).status).toBe(404);
  expect((await save([{ type: 'asset', asset }])).status).toBe(200);
  const served = await fetch(`${origin}/api/assets/${asset.id}`);
  expect(served.headers.get('content-security-policy')).toContain('sandbox');
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(svg);
});
it('serves a registered Markdown document unchanged for reading and as a download, never as a page', async () => {
  const source = new TextEncoder().encode('# Findings\r\n\r\n<script>alert(1)</script>\r\n![Figure](img/figure.png) — café\n');
  const asset = await (await upload(source, 'text/markdown', 'C:\\research\\Findings 2026.md')).json();
  expect(asset).toMatchObject({ mediaType: 'text/markdown', name: 'Findings 2026.md' });
  expect((await fetch(`${origin}/api/assets/${asset.id}?download`)).status).toBe(404);
  expect((await save([{ type: 'asset', asset }])).status).toBe(200);
  const read = await fetch(`${origin}/api/assets/${asset.id}`);
  expect(read.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
  expect(read.headers.get('content-security-policy')).toContain('sandbox');
  expect(read.headers.get('content-disposition')).toBeNull();
  expect(new Uint8Array(await read.arrayBuffer())).toEqual(source);
  const download = await fetch(`${origin}/api/assets/${asset.id}?download`);
  expect(download.headers.get('content-disposition')).toBe(`attachment; filename="Findings 2026.md"; filename*=UTF-8''Findings%202026.md`);
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(source);
});

it('registers an HTML document through the shared commands and serves the original as an attachment', async () => {
  const source = new Uint8Array(Buffer.from('<meta charset="windows-1252"><h1>R\u00e9sum\u00e9</h1>\r\n', 'latin1'));
  const asset = await (await upload(source, 'text/html', 'report.html')).json();
  const url = `${origin}/api/assets/${asset.id}`;
  expect((await fetch(`${url}/preview`)).status).toBe(404);

  const saved = await save([
    { type: 'asset', asset },
    { type: 'create', object: { ...object('html-report', 'document'), content: { text: 'report.html', assetId: asset.id } } },
  ]);
  expect(saved.status).toBe(200);
  expect((await saved.json()).assets[asset.id].path).toBe(`assets/${asset.id}.html`);
  const download = await fetch(url);
  expect(download.headers.get('content-type')).toBe('application/octet-stream');
  expect(download.headers.get('content-disposition')).toContain('attachment');
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(source);
  const preview = await fetch(`${url}/preview`);
  expect(preview.headers.get('content-security-policy')).toContain('sandbox');
  expect(await preview.text()).toContain('<h1>R\u00e9sum\u00e9</h1>');

  const differentType = await upload(source, 'text/markdown', 'report.md');
  expect(differentType.status).toBe(400);
  expect((await differentType.json()).error).toContain('different file type');
});
