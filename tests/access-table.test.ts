import { afterEach, expect, it } from 'vitest';
import { request } from 'node:http';
import { once } from 'node:events';
import { openAgentSettings } from '../src/server/agent-settings';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROUTES, type RouteId } from '../src/server/access';
import { hostHeaders, cleanup, object, project } from './helpers';

/**
 * Every address the host serves, called by every kind of caller. The answers are what the host gives today, so this stays
 * green while the access rules move into one table, and it fails when a route's rules change.
 */
const publicOrigin = 'https://board.example.ts.net';
const secret = 'access-secret';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const json = 'application/json';
let stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops) await stop(); stops = []; });

async function send(url: string, options: { method?: string; headers?: Record<string, string>; body?: string | Buffer | undefined } = {}) {
  const headers = options.body === undefined ? options.headers : { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) };
  const req = request(url, { ...options, headers });
  const response = once(req, 'response'); req.end(options.body);
  const [res] = await response;
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* Not JSON: a page. */ }
  return { status: res.statusCode!, setCookie: res.headers['set-cookie']?.[0].split(';')[0], body };
}

async function serve(sharing: { publicOrigin?: string }) {
  const folder = await project();
  const kind = { product: 'Codex', name: 'Codex', models: () => [], adapter: () => ({ async open() { return { async run() { return { status: 'completed' as const, explanation: 'Done.' }; } }; } }) };
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>FRAMES</title>');
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'access-test', folder, secret, await openAgentSettings(folder, { codex: kind }), sharing);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stops.push(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); await cleanup(folder); });
  // A card holding an HTML page, so the routes that serve one have something to serve.
  const local = { ...hostHeaders(server), Host: new URL(url).host, Origin: url, 'X-Frames-Board': store.boardId };
  const asset = (await send(url + '/api/assets', { method: 'POST', headers: { ...local, 'Content-Type': 'text/html', 'X-Frames-Asset-Name': 'page.html' }, body: '<h1>Page</h1>' })).body as { id: string };
  await send(url + '/api/commands', { method: 'POST', headers: { ...local, 'Content-Type': json }, body: JSON.stringify({ id: 'page', commands: [
    { type: 'asset', asset }, { type: 'create', object: { ...object('page-card', 'document'), content: { text: 'page.html', assetId: asset.id } } },
  ] }) });
  const card = (store.read().objects.find(item => item.id === 'page-card')!);
  return { url, browser: hostHeaders(server), boardId: store.boardId, page: { asset: asset.id, app: `/api/html-apps/page-card/${card.incarnation}/${asset.id}` } };
}

/** What a caller sends with every call; `page` is what the board page itself adds. */
interface Caller { name: string; headers: () => Promise<Record<string, string>> }
const pagesOwn = (origin: string, boardId: string) => ({ Origin: origin, 'X-Frames-Board': boardId });

async function callers(url: string, boardId: string, browser: Record<string, string>): Promise<Caller[]> {
  const local = { Host: new URL(url).host };
  const guest = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7' };
  const freshCookie = async () => (await send(url + '/', { headers: guest })).setCookie!;
  const joined = await freshCookie();
  const me = (await send(url + '/api/me', { headers: { ...guest, Cookie: joined } })).body as { id: string };
  await send(url + '/api/commands', { method: 'POST', headers: { ...guest, Cookie: joined, Origin: publicOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'join-' + me.id, commands: [{ type: 'rename', participantId: me.id, name: 'Joined guest' }] }) });
  const asGuest = { ...guest, ...pagesOwn(publicOrigin, boardId) };
  return [
    { name: 'host', headers: async () => ({ ...local, ...browser, ...pagesOwn(url, boardId) }) },
    // A command-line tool or script on the host's PC: no Origin, no board header.
    { name: 'host-bare', headers: async () => local },
    // Another website open in the host's browser: it can send to the local address but cannot pose as the board.
    { name: 'other-page', headers: async () => ({ ...local, Origin: 'https://other.example' }) },
    { name: 'guest-no-cookie', headers: async () => asGuest },
    { name: 'guest-not-joined', headers: async () => ({ ...asGuest, Cookie: await freshCookie() }) },
    { name: 'guest-joined', headers: async () => ({ ...asGuest, Cookie: joined }) },
    { name: 'agent', headers: async () => ({ ...local, Authorization: 'Bearer ' + secret }) },
    { name: 'agent-wrong-token', headers: async () => ({ ...local, Authorization: 'Bearer wrong' }) },
  ];
}

interface Probe { route?: RouteId; method: string; path: string; body?: (me: string) => unknown; type?: string; bytes?: Buffer; noOrigin?: boolean; extra?: Record<string, string> }
const unique = () => crypto.randomUUID();
const probes = (boardId: string, page: { asset: string; app: string }): Record<string, Probe> => ({
  'POST /api/host-session': { route: 'host-session', method: 'POST', path: '/api/host-session' },
  'POST /api/effects': { route: 'effects', method: 'POST', path: '/api/effects', type: json, body: () => ({ kind: 'confetti' }) },
  'POST /api/html-apps/:card/:n/:id/effect': { route: 'html-app-effect', method: 'POST', path: page.app + '/effect', type: json, body: () => ({ kind: 'rain' }) },
  'GET /api/debates': { route: 'debates', method: 'GET', path: '/api/debates' },
  'POST /api/debates/:unknown/vote': { route: 'debate-act', method: 'POST', path: '/api/debates/nothing/vote', type: json, body: () => ({ side: 0 }) },
  'POST /api/link-preview': { route: 'link-preview', method: 'POST', path: '/api/link-preview', type: json, body: () => ({ url: 'http://127.0.0.1:1/' }) },
  'GET /': { route: 'static', method: 'GET', path: '/' },
  'GET /missing.js': { route: 'static', method: 'GET', path: '/missing.js' },
  'GET /api/host': { route: 'host', method: 'GET', path: '/api/host' },
  'GET /api/health': { route: 'health', method: 'GET', path: '/api/health' },
  'GET /api/me': { route: 'me', method: 'GET', path: '/api/me' },
  'GET /api/board': { route: 'board', method: 'GET', path: '/api/board' },
  'GET /api/export': { route: 'export', method: 'GET', path: '/api/export' },
  'GET /api/agent-task-progress': { route: 'task-progress', method: 'GET', path: `/api/agent-task-progress?board=${boardId}` },
  'GET /api/agent-settings': { route: 'settings', method: 'GET', path: '/api/agent-settings' },
  'PUT /api/agent-settings': { route: 'settings-save', method: 'PUT', path: '/api/agent-settings', type: json, body: () => ({ agents: [] }) },
  'POST /api/agent-settings': { route: 'settings-other', method: 'POST', path: '/api/agent-settings', type: json, body: () => ({ agents: [] }) },
  'GET /api/agent-settings/check': { route: 'check', method: 'GET', path: '/api/agent-settings/check?agent=codex', extra: { 'X-Frames-Board': boardId } },
  'POST /api/agent-settings/check': { route: 'check-other', method: 'POST', path: '/api/agent-settings/check?agent=codex' },
  'GET /api/agent-settings/connectors': { route: 'connectors', method: 'GET', path: '/api/agent-settings/connectors?agent=codex', extra: { 'X-Frames-Board': boardId } },
  'POST /api/agent-settings/connectors': { route: 'connectors-other', method: 'POST', path: '/api/agent-settings/connectors?agent=codex' },
  'GET /api/cleared': { route: 'marks-read', method: 'GET', path: '/api/cleared' },
  'POST /api/cleared': { route: 'marks-add', method: 'POST', path: '/api/cleared', type: json, body: () => [] },
  'GET /api/read-mentions': { route: 'marks-read', method: 'GET', path: '/api/read-mentions' },
  'POST /api/read-mentions': { route: 'marks-add', method: 'POST', path: '/api/read-mentions', type: json, body: () => [] },
  'POST /api/commands (create)': { route: 'commands', method: 'POST', path: '/api/commands', type: json, body: () => ({ id: unique(), commands: [{ type: 'create', object: object() }] }) },
  'POST /api/commands (rename self)': { route: 'commands', method: 'POST', path: '/api/commands', type: json, body: me => ({ id: unique(), commands: [{ type: 'rename', participantId: me, name: 'Probe ' + unique().slice(0, 8) }] }) },
  'POST /api/commands (text)': { route: 'commands', method: 'POST', path: '/api/commands', type: 'text/plain', body: () => 'x' },
  'POST /api/assets (markdown)': { route: 'assets-add', method: 'POST', path: '/api/assets', type: 'text/markdown', bytes: Buffer.from('# Note'), extra: { 'X-Frames-Asset-Name': 'note.md' } },
  'POST /api/assets (image)': { route: 'assets-add', method: 'POST', path: '/api/assets', type: 'image/png', bytes: png, extra: { 'X-Frames-Asset-Name': 'dot.png' } },
  'GET /api/assets/:id': { route: 'asset', method: 'GET', path: '/api/assets/' + page.asset },
  'GET /api/assets/:id/preview': { route: 'asset', method: 'GET', path: `/api/assets/${page.asset}/preview?card=page-card` },
  'GET /api/assets/:unknown': { route: 'asset', method: 'GET', path: '/api/assets/' + '0'.repeat(64) },
  'GET /api/html-apps/:card/:n/:id': { route: 'html-app', method: 'GET', path: page.app },
  'GET /api/html-apps/:card/:n/:id/shared': { route: 'html-app-shared', method: 'GET', path: page.app + '/shared' },
  'POST /api/html-apps/:card/:n/:id/shared': { route: 'html-app-shared-write', method: 'POST', path: page.app + '/shared', type: json, body: () => ({ key: 'probe', value: 1 }) },
  'PUT /api/html-apps/:card/:n/:id': { route: 'html-app-save', method: 'PUT', path: page.app, type: 'application/octet-stream', bytes: Buffer.from('{}'), extra: { 'X-Frames-App-Revision': '0' } },
  'GET /api/html-apps/:unknown': { route: 'html-app', method: 'GET', path: '/api/html-apps/page-card/1/' + '0'.repeat(64) },
  'GET /api/members': { route: 'members', method: 'GET', path: '/api/members', extra: { 'X-Frames-Board': boardId } },
  'POST /api/members/remove': { route: 'members-remove', method: 'POST', path: '/api/members/remove', type: json, body: () => ({ ids: [] }) },
  'GET /api/agent/tools': { route: 'agent-tools', method: 'GET', path: '/api/agent/tools', noOrigin: true },
  'POST /api/agent/call': { route: 'agent-call', method: 'POST', path: '/api/agent/call', type: json, body: () => ({}), noOrigin: true, extra: { 'X-Frames-Agent': 'nothing' } },
  'POST /api/agent/tasks': { route: 'agent-tasks', method: 'POST', path: '/api/agent/tasks', type: json, body: () => ({}), noOrigin: true, extra: { 'X-Frames-Agent': 'nothing' } },
  'GET /api/agent/other': { route: 'agent-other', method: 'GET', path: '/api/agent/other', noOrigin: true },
  'GET /api/nothing': { method: 'GET', path: '/api/nothing' },
  'POST /api/nothing': { method: 'POST', path: '/api/nothing', type: json, body: () => ({}) },
  'DELETE /api/board': { method: 'DELETE', path: '/api/board' },
  'HEAD /api/board': { method: 'HEAD', path: '/api/board' },
});

async function matrix(url: string, boardId: string, browser: Record<string, string>, page: { asset: string; app: string }) {
  const all = await callers(url, boardId, browser);
  const table: Record<string, number[]> = {};
  for (const [name, probe] of Object.entries(probes(boardId, page))) {
    table[name] = [];
    for (const caller of all) {
      const headers = await caller.headers();
      const me = (await send(url + '/api/me', { headers })).body as { id?: string };
      if (probe.noOrigin) delete headers['Origin'];
      const body = probe.bytes ?? (probe.body ? JSON.stringify(probe.body(me.id ?? '')) : undefined);
      // A page that is not the board cannot add the board's header either, so the probe's own is dropped for it.
      const extra = { ...probe.extra };
      if (caller.name === 'other-page') delete extra['X-Frames-Board'];
      const answer = await send(url + probe.path, { method: probe.method, headers: { ...headers, ...(probe.type ? { 'Content-Type': probe.type } : {}), ...extra }, body });
      table[name].push(answer.status);
    }
  }
  return { callers: all.map(caller => caller.name), table };
}

/** One line per probe: the status each caller gets, in the order host, host-bare, other-page, guest-no-cookie, guest-not-joined, guest-joined, agent, agent-wrong-token. */
const expected: Record<string, number[]> = {
  'POST /api/host-session': [403, 403, 403, 403, 403, 403, 403, 403],
  'POST /api/effects': [200, 403, 403, 403, 403, 200, 403, 403],
  'POST /api/html-apps/:card/:n/:id/effect': [200, 403, 403, 403, 403, 200, 403, 403],
  'GET /api/debates': [200, 200, 200, 200, 200, 200, 200, 200],
  'POST /api/debates/:unknown/vote': [404, 403, 403, 403, 403, 404, 403, 403],
  'POST /api/link-preview': [200, 403, 403, 403, 403, 200, 403, 403],
  'GET /': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /missing.js': [404, 404, 404, 404, 404, 404, 404, 404],
  'GET /api/host': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/health': [200, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/me': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/board': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/export': [200, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/agent-task-progress': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/agent-settings': [200, 403, 403, 403, 403, 403, 403, 403],
  'PUT /api/agent-settings': [200, 403, 403, 403, 403, 403, 403, 403],
  'POST /api/agent-settings': [405, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/agent-settings/check': [200, 403, 403, 403, 403, 403, 403, 403],
  'POST /api/agent-settings/check': [405, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/agent-settings/connectors': [200, 403, 403, 403, 403, 403, 403, 403],
  'POST /api/agent-settings/connectors': [405, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/cleared': [200, 200, 200, 200, 200, 200, 200, 200],
  'POST /api/cleared': [200, 403, 403, 403, 403, 200, 403, 403],
  'GET /api/read-mentions': [200, 200, 200, 200, 200, 200, 200, 200],
  'POST /api/read-mentions': [200, 403, 403, 403, 403, 200, 403, 403],
  'POST /api/commands (create)': [200, 403, 403, 403, 403, 200, 403, 403],
  'POST /api/commands (rename self)': [200, 403, 403, 403, 200, 200, 403, 403],
  'POST /api/commands (text)': [415, 403, 403, 403, 415, 415, 403, 403],
  'POST /api/assets (markdown)': [201, 403, 403, 403, 403, 201, 403, 403],
  'POST /api/assets (image)': [201, 403, 403, 403, 201, 201, 403, 403],
  'GET /api/assets/:id': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/assets/:id/preview': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/assets/:unknown': [404, 404, 404, 404, 404, 404, 404, 404],
  'GET /api/html-apps/:card/:n/:id': [200, 200, 200, 200, 200, 200, 200, 200],
  'GET /api/html-apps/:card/:n/:id/shared': [200, 200, 200, 200, 200, 200, 200, 200],
  'POST /api/html-apps/:card/:n/:id/shared': [200, 403, 403, 403, 403, 200, 403, 403],
  'PUT /api/html-apps/:card/:n/:id': [400, 403, 403, 403, 403, 400, 403, 403],
  'GET /api/html-apps/:unknown': [404, 404, 404, 404, 404, 404, 404, 404],
  'GET /api/members': [200, 403, 403, 403, 403, 403, 403, 403],
  'POST /api/members/remove': [200, 403, 403, 403, 403, 403, 403, 403],
  'GET /api/agent/tools': [401, 401, 401, 403, 403, 403, 200, 401],
  'POST /api/agent/call': [401, 401, 401, 403, 403, 403, 400, 401],
  'POST /api/agent/tasks': [401, 401, 401, 403, 403, 403, 403, 401],
  'GET /api/agent/other': [401, 401, 401, 403, 403, 403, 404, 401],
  'GET /api/nothing': [404, 404, 404, 404, 404, 404, 404, 404],
  'POST /api/nothing': [404, 404, 404, 403, 403, 404, 404, 404],
  'DELETE /api/board': [404, 404, 404, 403, 403, 404, 404, 404],
  'HEAD /api/board': [404, 404, 404, 404, 404, 404, 404, 404]
};

it('answers every route for every kind of caller as it does today', async () => {
  const { url, boardId, browser, page } = await serve({ publicOrigin });
  const { callers: names, table } = await matrix(url, boardId, browser, page);
  if (process.env['PRINT_ACCESS']) console.log(names.join(' '), '\n' + Object.entries(table).map(([name, statuses]) => `  '${name}': [${statuses.join(', ')}],`).join('\n'));
  expect(table).toEqual(expected);
});

it('refuses every route to a forwarded request when the board is not shared', async () => {
  const { url, boardId, page } = await serve({});
  const local = { Host: new URL(url).host };
  for (const forwarding of [{ 'X-Forwarded-For': '203.0.113.7' }, { Forwarded: 'for=203.0.113.7' }] as Record<string, string>[]) {
    for (const [name, probe] of Object.entries(probes(boardId, page))) {
      const headers = { ...local, ...forwarding, ...pagesOwn(url, boardId), Authorization: 'Bearer ' + secret, ...(probe.type ? { 'Content-Type': probe.type } : {}), ...probe.extra };
      const body = probe.bytes ?? (probe.body ? JSON.stringify(probe.body('')) : undefined);
      expect([name, (await send(url + probe.path, { method: probe.method, headers, body })).status]).toEqual([name, 403]);
    }
  }
});

it('treats a forwarded request that names the local address as a guest, never as the host or an agent', async () => {
  const { url, boardId, browser } = await serve({ publicOrigin });
  const headers = { ...browser, Host: new URL(url).host, 'X-Forwarded-For': '203.0.113.7', Authorization: 'Bearer ' + secret, ...pagesOwn(url, boardId) };
  expect((await send(url + '/api/me', { headers })).body).toEqual({ id: null, host: false });
  expect((await send(url + '/api/agent/tools', { headers })).status).toBe(403);
  expect((await send(url + '/api/agent-settings', { headers })).status).toBe(403);
});

it('has a probe for every route in the table, and for calls that match none', async () => {
  const { boardId, page } = await serve({ publicOrigin });
  const probed = new Set(Object.values(probes(boardId, page)).map(probe => probe.route));
  expect(ROUTES.map(route => route.id).filter(id => !probed.has(id))).toEqual([]);
  expect(Object.entries(probes(boardId, page)).filter(([, probe]) => !probe.route).map(([name]) => name)).toEqual(['GET /api/nothing', 'POST /api/nothing', 'DELETE /api/board', 'HEAD /api/board']);
});

it('stops reading a body at the limit its route declares', async () => {
  const { url, boardId, browser, page } = await serve({ publicOrigin });
  const host = { ...browser, Host: new URL(url).host, ...pagesOwn(url, boardId), Authorization: 'Bearer ' + secret };
  for (const route of ROUTES.filter(route => route.body)) {
    const [name, probe] = Object.entries(probes(boardId, page)).find(([, probe]) => probe.route === route.id)!;
    const headers = { ...host, ...(probe.type ? { 'Content-Type': probe.type } : {}), ...probe.extra };
    const tooBig = await send(url + probe.path, { method: probe.method, headers, body: Buffer.alloc(route.body! + 1, 32) });
    expect([name, tooBig.status]).toEqual([name, 413]);
  }
});

it('lets a guest who is not on the board send only the save that names them', async () => {
  const { url, boardId } = await serve({ publicOrigin });
  const guest = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7', ...pagesOwn(publicOrigin, boardId), 'Content-Type': json };
  const save = async (cookie: string, commands: (me: string) => unknown[]) => {
    const headers = { ...guest, Cookie: cookie };
    const me = ((await send(url + '/api/me', { headers })).body as { id: string }).id;
    return (await send(url + '/api/commands', { method: 'POST', headers, body: JSON.stringify({ id: unique(), commands: commands(me) }) })).status;
  };
  const cookie = async () => (await send(url + '/', { headers: guest })).setCookie!;
  const rename = (me: string) => ({ type: 'rename', participantId: me, name: 'Guest ' + unique().slice(0, 8) });
  expect(await save(await cookie(), me => [{ type: 'create', object: object() }])).toBe(403);
  expect(await save(await cookie(), me => [rename(me), { type: 'create', object: object() }])).toBe(403);
  expect(await save(await cookie(), me => [{ type: 'rename', participantId: 'someone-else', name: 'Not me' }, rename(me)])).toBe(403);
  expect(await save(await cookie(), me => [rename(me)])).toBe(200);
});
