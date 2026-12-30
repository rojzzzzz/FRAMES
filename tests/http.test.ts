import { afterAll, beforeAll, expect, it } from 'vitest';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, cleanup, object, project } from './helpers';

let folder: string;
let server: ReturnType<typeof createBoardServer> | undefined;
let origin: string;

beforeAll(async () => {
  folder = await project();
  const client = join(folder, 'client');
  await mkdir(join(client, 'assets'), { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  server = createBoardServer(await ProjectStore.open(folder), 'test-host', client);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (server?.listening) {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
  await cleanup(folder);
});

it.each(['/%E0', '/index%00.html'])('returns Not found for a malformed page address (%s)', async (pathname) => {
  const response = await fetch(origin + pathname);

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'Not found.' });
});

it.each(['/assets/', '/assets', '/index.html/missing'])('returns Not found when the address does not name a file (%s)', async (pathname) => {
  const response = await fetch(origin + pathname);

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'Not found.' });
});

it('delivers a clear response for a save over 4,000,000 bytes', async () => {
  const response = await fetch(origin + '/api/commands', {
    method: 'POST',
    headers: { ...hostHeaders(server!), 'Content-Type': 'application/json' },
    body: ' '.repeat(4_000_001),
  });

  expect(response.status).toBe(413);
  expect(await response.json()).toEqual({ error: 'This change is too large. Save smaller changes.' });
});

it('delivers a 413 for a chunked save and keeps the connection usable', async () => {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const rejected = request(origin + '/api/commands', {
      agent,
      signal: AbortSignal.timeout(5_000),
      method: 'POST',
      headers: { ...hostHeaders(server!), 'Content-Type': 'application/json' },
    });
    const responseReceived = once(rejected, 'response');
    rejected.write(' '.repeat(3_999_999) + 'é');

    const [response] = await responseReceived;
    rejected.end(' '.repeat(1_000_000));
    expect(response.statusCode).toBe(413);
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk);
    expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toEqual({ error: 'This change is too large. Save smaller changes.' });

    const next = request(origin + '/api/board', { agent, signal: AbortSignal.timeout(5_000) });
    const nextResponse = once(next, 'response');
    next.end();

    const [board] = await nextResponse;
    expect(board.statusCode).toBe(200);
    expect(next.reusedSocket).toBe(true);
    board.resume();
  } finally {
    agent.destroy();
  }
});

it('accepts a valid save at exactly 4,000,000 bytes', async () => {
  const note = object('save-at-limit');
  const body = JSON.stringify({ id: 'save-at-limit', commands: [{ type: 'create', object: note }] });
  const response = await fetch(origin + '/api/commands', {
    method: 'POST',
    headers: { ...hostHeaders(server!), 'Content-Type': 'application/json' },
    body: ' '.repeat(4_000_000 - Buffer.byteLength(body)) + body,
  });

  expect(response.status).toBe(200);
  expect((await response.json()).objects).toContainEqual(expect.objectContaining({ id: note.id, content: note.content }));
});
