import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { brotliCompress, brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

vi.mock('node:zlib', async original => {
  const zlib = await original<typeof import('node:zlib')>();
  return { ...zlib, brotliCompress: vi.fn(zlib.brotliCompress) };
});

const SCRIPT = 'console.log("FRAMES");\n'.repeat(200);
let folder: string, client: string, origin: string;
let store: ProjectStore;
let server: ReturnType<typeof createBoardServer>;

beforeAll(async () => {
  folder = await project();
  client = join(folder, 'client');
  await mkdir(join(client, 'assets'), { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  await writeFile(join(client, 'theme.js'), SCRIPT);
  await writeFile(join(client, 'assets', 'board-nRtNB-qU.js'), SCRIPT);
  await writeFile(join(client, 'assets', 'plain.js'), SCRIPT);
  await writeFile(join(client, 'assets', 'star-DGK1sA3c.png'), Buffer.alloc(4096));
  await writeFile(join(client, 'assets', 'mark-DoO6gA31.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  store = await ProjectStore.open(folder);
  server = createBoardServer(store, 'test-host', client);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  const closed = once(server, 'close');
  server.close(); server.closeAllConnections();
  await closed;
  await cleanup(folder);
});

type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer };
/** One request as it is on the wire: `fetch` would ask for compression itself and hide the compressed bytes. */
const get = (path: string, headers: Record<string, string> = {}, body?: string) => new Promise<Answer>((resolve, reject) => {
  const call = request(origin + path, { agent: false, headers, method: body === undefined ? 'GET' : 'POST' }, response => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }));
    response.on('error', reject);
  });
  call.on('error', reject);
  call.end(body);
});

it('lets a browser keep a file whose name changes with its content', async () => {
  const response = await get('/assets/board-nRtNB-qU.js');

  expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.headers['content-security-policy']).toContain("default-src 'self'");
});

it.each(['/', '/theme.js', '/assets/plain.js'])('has a browser ask whether %s changed before using its copy', async path => {
  const first = await get(path);
  expect(first.headers['cache-control']).toBe('private, no-cache');

  const again = await get(path, { 'If-None-Match': String(first.headers['etag']) });

  expect(again.status).toBe(304);
  expect(again.body).toHaveLength(0);
  expect(again.headers['content-security-policy']).toBe(first.headers['content-security-policy']);
});

it('sends the page of a new build to a browser holding the old one', async () => {
  const old = await get('/');
  await writeFile(join(client, 'index.html'), '<!doctype html><title>BOARDS</title>');

  const response = await get('/', { 'If-None-Match': String(old.headers['etag']) });

  expect(response.status).toBe(200);
  expect(response.body.toString()).toBe('<!doctype html><title>BOARDS</title>');
});

it('gives a browser without a cookie one even when its copy of the page is current', async () => {
  const { headers } = await get('/');

  const again = await get('/', { 'If-None-Match': String(headers['etag']) });

  expect(again.status).toBe(304);
  expect(String(again.headers['set-cookie'])).toMatch(/^frames_browser=/);
});

it.each([['br', 'gzip, deflate, br, zstd', brotliDecompressSync], ['gzip', 'gzip', gunzipSync], ['gzip', 'br;q=0, gzip;q=0.5', gunzipSync]] as const)('sends app files in %s to a browser that takes "%s"', async (encoding, accepts, decompress) => {
  const response = await get('/assets/board-nRtNB-qU.js', { 'Accept-Encoding': accepts });

  expect(response.headers['content-encoding']).toBe(encoding);
  expect(response.headers['vary']).toBe('Accept-Encoding');
  expect(response.headers['content-type']).toBe('text/javascript; charset=utf-8');
  expect(response.body.length).toBeLessThan(500);
  expect(decompress(response.body).toString()).toBe(SCRIPT);
});

it.each([['no Accept-Encoding', {}], ['only formats the host does not have', { 'Accept-Encoding': 'zstd' }], ['br and gzip refused', { 'Accept-Encoding': 'br;q=0, gzip;q=0.0' }]])('sends app files as they are when the client asks for %s', async (_, headers) => {
  const response = await get('/assets/board-nRtNB-qU.js', headers as Record<string, string>);

  expect(response.headers['content-encoding']).toBeUndefined();
  expect(response.headers['vary']).toBe('Accept-Encoding');
  expect(response.body.toString()).toBe(SCRIPT);
});

it.each([['a picture', '/assets/star-DGK1sA3c.png', 4096], ['a tiny file', '/assets/mark-DoO6gA31.svg', 41]])('does not compress %s', async (_, path, size) => {
  const response = await get(path, { 'Accept-Encoding': 'br' });

  expect(response.headers['content-encoding']).toBeUndefined();
  expect(response.body).toHaveLength(size);
});

it('sends the saved board compressed, and the new one after a save', async () => {
  const save = async (id: string) => {
    const saved = await get('/api/commands', { 'Content-Type': 'application/json', 'Accept-Encoding': 'br' }, JSON.stringify({ id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] }));
    expect(saved.status).toBe(200);
    return JSON.parse(brotliDecompressSync(saved.body).toString()).objects.map((item: { id: string }) => item.id);
  };
  const read = async (accepts: string, decompress: (body: Buffer) => Buffer) => {
    const response = await get('/api/board', { 'Accept-Encoding': accepts });
    expect(response.headers['content-encoding']).toBe(accepts);
    expect(response.headers['cache-control']).toBe('no-store');
    return JSON.parse(decompress(response.body).toString());
  };

  expect(await save('first')).toEqual(['first']);
  expect(await read('br', brotliDecompressSync)).toEqual(JSON.parse(await readFile(store.file, 'utf8')));
  expect(await save('second')).toEqual(['first', 'second']);
  expect(await read('br', brotliDecompressSync)).toEqual(JSON.parse(await readFile(store.file, 'utf8')));
  expect(await read('gzip', gunzipSync)).toEqual(JSON.parse(await readFile(store.file, 'utf8')));
  expect(JSON.parse((await get('/api/board')).body.toString())).toEqual(JSON.parse(await readFile(store.file, 'utf8')));
});

it.each(['/api/board', '/assets/board-3xQp_7aZ.js'])('makes %s ready once for everyone who asks at the same time or later', async path => {
  await writeFile(join(client, 'assets', 'board-3xQp_7aZ.js'), SCRIPT + '// once');
  await store.change({ id: `once-${path.length}`, commands: [{ type: 'create', object: object(`once-${path.length}`) }] });
  const copies = vi.spyOn(globalThis, 'structuredClone');
  vi.mocked(brotliCompress).mockClear();
  const ask = () => get(path, { 'Accept-Encoding': 'br' });

  const answers = [...await Promise.all([ask(), ask(), ask(), ask()]), await ask()];

  expect(answers.map(answer => answer.headers['content-encoding'])).toEqual(['br', 'br', 'br', 'br', 'br']);
  expect(brotliCompress).toHaveBeenCalledTimes(1);
  expect(copies).not.toHaveBeenCalled();
  copies.mockRestore();
});

it('sends a file as it is when compressing it fails, and tries again for the next browser', async () => {
  await writeFile(join(client, 'assets', 'board-9kLm-2bC.js'), SCRIPT + '// retry');
  vi.mocked(brotliCompress).mockImplementationOnce(((_bytes: Buffer, _options: object, done: (error: Error) => void) => { done(new Error('out of memory')); }) as never);
  const ask = () => get('/assets/board-9kLm-2bC.js', { 'Accept-Encoding': 'br' });

  const failed = await ask(), next = await ask();

  expect(failed.headers['content-encoding']).toBeUndefined();
  expect(failed.body.toString()).toBe(SCRIPT + '// retry');
  expect(next.headers['content-encoding']).toBe('br');
});

it('never sends a board that a caller changed in its own copy', async () => {
  const { title } = store.read();
  store.read().title = 'Only in this copy';

  expect(JSON.parse((await get('/api/board')).body.toString()).title).toBe(title);
});

it('keeps answering after clients leave in the middle of a large board', async () => {
  // More than a socket takes at once, and random so that it stays so when compressed.
  const texts = Array.from({ length: 15 }, () => randomBytes(99_000).toString('hex'));
  await store.change({ id: 'large', commands: texts.map((text, i) => ({ type: 'create', object: { ...object(`large-${i}`), content: { text } } })) });
  const leave = (accepts: string) => new Promise<void>((resolve, reject) => {
    const call = request(origin + '/api/board', { agent: false, headers: { 'Accept-Encoding': accepts } }, response => {
      response.once('data', () => { response.destroy(); resolve(); });
    });
    call.on('error', reject);
    call.end();
  });

  await Promise.all(['br', 'gzip', 'identity', 'br'].map(leave));

  const response = await get('/api/board', { 'Accept-Encoding': 'br' });
  expect(JSON.parse(brotliDecompressSync(response.body).toString()).objects.slice(-15).map((item: { content: { text: string } }) => item.content.text)).toEqual(texts);
});
