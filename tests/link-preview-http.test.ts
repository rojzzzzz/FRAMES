import { afterEach, expect, it } from 'vitest';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { isBlockedAddress } from '../src/server/link-preview';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, cleanup, project } from './helpers';

let stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops) await stop(); stops = []; });

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  stops.push(async () => { server.closeAllConnections(); server.close(); await once(server, 'close'); });
  return (server.address() as AddressInfo).port;
}
async function host(links?: Parameters<typeof createBoardServer>[7]) {
  const folder = await project('Link host '), client = join(folder, 'client');
  await mkdir(client, { recursive: true }); await writeFile(join(client, 'index.html'), '<!doctype html>');
  const store = await ProjectStore.open(folder), server = createBoardServer(store, 'links', client, undefined, undefined, {}, undefined, links);
  stops.push(async () => { await store.idle(); await cleanup(folder); });
  const port = await listen(server), origin = `http://127.0.0.1:${port}`;
  const ask = (body: unknown) => fetch(origin + '/api/link-preview', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': 'application/json', Origin: origin, 'X-Frames-Board': store.boardId }, body: JSON.stringify(body) });
  return { ask, origin };
}

it('answers a link address with the preview the host saved', async () => {
  const page = createServer((_, response) => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<title>Team handbook</title><meta name="description" content="How we work.">'); });
  const port = await listen(page);
  const { ask } = await host({ lookup: async () => ['127.0.0.1'], isBlocked: address => address !== '127.0.0.1' && isBlockedAddress(address) });
  const response = await ask({ url: `http://handbook.test:${port}/` });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: 'Team handbook', status: 'ready', site: 'handbook.test', description: 'How we work.' });
});

it('refuses an address that is not a web address', async () => {
  const { ask } = await host();
  for (const body of [{ url: 'javascript:alert(1)' }, { url: 5 }, {}, 'text']) {
    const response = await ask(body);
    expect([JSON.stringify(body), response.status, await response.json()]).toEqual([JSON.stringify(body), 400, { error: 'Enter a web address that starts with http:// or https://.' }]);
  }
});

it('does not fetch a private-network address, and still answers with a card that holds the host', async () => {
  let asked = 0;
  const page = createServer((_, response) => { asked++; response.end('<title>Secret</title>'); });
  const port = await listen(page);
  const { ask } = await host();
  expect(await (await ask({ url: `http://127.0.0.1:${port}/admin` })).json()).toEqual({ text: '127.0.0.1', status: 'unavailable', site: '127.0.0.1' });
  expect(asked).toBe(0);
});

it('lets the board page frame only its own cards and the providers that open live', async () => {
  const { origin } = await host();
  const policy = (await fetch(origin + '/index.html')).headers.get('content-security-policy');
  expect(policy).toContain("frame-src 'self' https://www.youtube.com https://player.vimeo.com https://www.loom.com https://embed.figma.com https://www.google.com https://miro.com;");
  expect(policy).toContain("frame-ancestors 'none'");
});
