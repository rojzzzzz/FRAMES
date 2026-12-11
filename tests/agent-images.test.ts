import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { agentSecret } from '../src/server/agent-secret';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const hosts: { stop: () => Promise<void> }[] = [];
const folders: string[] = [];
const codexHome = { value: '' };
const originalHome = process.env['CODEX_HOME'];
beforeEach(async () => {
  codexHome.value = await project('Codex home ');
  folders.push(codexHome.value);
  process.env['CODEX_HOME'] = codexHome.value;
});
afterEach(async () => {
  if (originalHome === undefined) delete process.env['CODEX_HOME']; else process.env['CODEX_HOME'] = originalHome;
  for (const host of hosts.splice(0)) await host.stop();
  for (const folder of folders.splice(0)) await cleanup(folder);
});

async function openBoard() {
  const folder = await project('Image project ');
  folders.push(folder);
  const secret = await agentSecret(folder);
  const server = createBoardServer(await ProjectStore.open(folder), 'agent-image-host', join(folder, 'client'), secret);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  hosts.push({ stop: async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; } });
  return { folder, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, secret };
}
type Board = Awaited<ReturnType<typeof openBoard>>;
async function call(board: Board, tool: string, args: object) {
  const response = await fetch(board.url + 'api/agent/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${board.secret}`, 'X-Frames-Agent': 'Codex' },
    body: JSON.stringify({ requestId: crypto.randomUUID(), tool, arguments: args }),
  });
  return { status: response.status, body: await response.json() };
}
/** Where Codex saves an image it generates: CODEX_HOME/generated_images/<thread>/<name>. */
async function generated(name = 'exec-1.png', bytes: Buffer | string = png) {
  const folder = join(codexHome.value, 'generated_images', 'thread-1');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), bytes);
  return join(folder, name);
}

it('puts an image Codex generated on the board as a new image card', async () => {
  const board = await openBoard();
  const path = await generated();
  const result = await call(board, 'attach_asset', { basedOn: 0, path });
  expect(result).toMatchObject({ status: 200, body: { revision: 1, mediaType: 'image/png' } });
  const asset = await fetch(board.url + 'api/assets/' + result.body.assetId);
  expect(Buffer.from(await asset.arrayBuffer()).equals(png)).toBe(true);
  const read = await call(board, 'read_objects', { ids: [result.body.objectId] });
  expect(read.body.items[0]).toMatchObject({ type: 'image' });
});

it('attaches a generated image to an HTML document so its source can name it, and shows it in the card', async () => {
  const board = await openBoard();
  const page = await call(board, 'attach_asset', { basedOn: 0, name: 'page.html', text: '<h1>Launch</h1>' });
  const id = page.body.objectId as string;
  const attached = await call(board, 'attach_asset', { basedOn: page.body.revision, objectId: id, path: await generated(), as: 'hero.png' });
  expect(attached).toMatchObject({ status: 200, body: { objectId: id, reference: 'hero.png', mediaType: 'image/png' } });
  const edited = await call(board, 'edit_document', { basedOn: attached.body.revision, id, edits: [{ old: '<h1>Launch</h1>', new: '<img src="hero.png" alt="Hero"><h1>Launch</h1>' }] });
  expect(edited.status).toBe(200);
  const read = await call(board, 'read_objects', { ids: [id] });
  expect(read.body.items[0].source).toBe('<img src="hero.png" alt="Hero"><h1>Launch</h1>');
  expect(read.body.items[0].content.images).toEqual({ 'hero.png': attached.body.assetId });
  const preview = await fetch(`${board.url}api/assets/${read.body.items[0].content.assetId}/preview?card=${id}`);
  expect(await preview.text()).toContain('src="data:image/png;base64,' + png.toString('base64') + '"');
  const bare = await fetch(`${board.url}api/assets/${read.body.items[0].content.assetId}/preview`);
  expect(await bare.text()).not.toContain('data:image');
});

it('attaches an image from the project to a Markdown document under the name the document uses', async () => {
  const board = await openBoard();
  await writeFile(join(board.folder, 'photo.png'), png);
  const doc = await call(board, 'attach_asset', { basedOn: 0, name: 'notes.md', text: '# Notes' });
  const attached = await call(board, 'attach_asset', { basedOn: doc.body.revision, objectId: doc.body.objectId, path: 'photo.png' });
  expect(attached).toMatchObject({ status: 200, body: { reference: 'photo.png' } });
  const read = await call(board, 'read_objects', { ids: [doc.body.objectId] });
  expect(read.body.items[0].content.images).toEqual({ 'photo.png': attached.body.assetId });
});

it('refuses image paths outside the project and the generated-images folder', async () => {
  const board = await openBoard();
  const elsewhere = await project('Elsewhere ');
  folders.push(elsewhere);
  await writeFile(join(elsewhere, 'secret.png'), png);
  await generated();
  const outside = await mkdir(join(codexHome.value, 'generated_images', 'link'), { recursive: true }).then(() => join(codexHome.value, 'generated_images', 'link', 'out'));
  await symlink(elsewhere, outside, 'junction');
  for (const path of [
    join(elsewhere, 'secret.png'),
    join(codexHome.value, 'config.png'),
    join(codexHome.value, 'generated_images', 'thread-1', '..', '..', 'config.png'),
    join(outside, 'secret.png'),
    join(board.folder, '.frames', 'board.png'),
  ]) {
    const result = await call(board, 'attach_asset', { basedOn: 0, path });
    expect(result, path).toMatchObject({ status: expect.any(Number), body: { error: { code: expect.stringMatching(/path_refused|file_not_found/) } } });
    expect([403, 404]).toContain(result.status);
  }
  await writeFile(join(codexHome.value, 'generated_images', 'notes.md'), '# not an image');
  const doc = await call(board, 'attach_asset', { basedOn: 0, path: join(codexHome.value, 'generated_images', 'notes.md') });
  expect(doc).toMatchObject({ status: 403, body: { error: { code: 'path_refused' } } });
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(0);
});

it('refuses a file that is not the image its name says, and an SVG for an HTML document', async () => {
  const board = await openBoard();
  const fake = await generated('fake.png', 'not a png');
  expect(await call(board, 'attach_asset', { basedOn: 0, path: fake })).toMatchObject({ status: 415, body: { error: { code: 'unsupported_file' } } });
  await writeFile(join(board.folder, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const page = await call(board, 'attach_asset', { basedOn: 0, name: 'page.html', text: '<p>x</p>' });
  expect(await call(board, 'attach_asset', { basedOn: 1, objectId: page.body.objectId, path: 'logo.svg' }))
    .toMatchObject({ status: 415, body: { error: { code: 'unsupported_file' } } });
  const svg = join(codexHome.value, 'generated_images', 'thread-1', 'a.svg');
  await generated();
  await writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg"/>');
  expect(await call(board, 'attach_asset', { basedOn: 1, path: svg })).toMatchObject({ status: 403, body: { error: { code: 'path_refused' } } });
});

it('refuses a generated image above 25 MB', async () => {
  const board = await openBoard();
  const big = Buffer.concat([png, Buffer.alloc(25 * 1024 * 1024)]);
  const result = await call(board, 'attach_asset', { basedOn: 0, path: await generated('big.png', big) });
  expect(result).toMatchObject({ status: 413, body: { error: { code: 'too_large' } } });
});

it('rejects an attachment based on an outdated revision of the document', async () => {
  const board = await openBoard();
  const page = await call(board, 'attach_asset', { basedOn: 0, name: 'page.html', text: '<p>a</p>' });
  const id = page.body.objectId as string;
  const newer = await call(board, 'attach_asset', { basedOn: page.body.revision, objectId: id, name: 'page.html', text: '<p>b</p>' });
  expect(newer.status).toBe(200);
  const late = await call(board, 'attach_asset', { basedOn: page.body.revision, objectId: id, path: await generated(), as: 'hero.png' });
  expect(late).toMatchObject({ status: 409, body: { error: { code: 'stale' } } });
  const read = await call(board, 'read_objects', { ids: [id] });
  expect(read.body.items[0].content.images ?? {}).toEqual({});
});

it('refuses a document reference that is not a plain relative name', async () => {
  const board = await openBoard();
  const page = await call(board, 'attach_asset', { basedOn: 0, name: 'page.html', text: '<p>a</p>' });
  for (const as of ['/etc/x.png', '../x.png', 'https://x.test/a.png', 'data:image/png;base64,AA']) {
    const result = await call(board, 'attach_asset', { basedOn: 1, objectId: page.body.objectId, path: await generated(), as });
    expect(result, as).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments' } } });
  }
});
