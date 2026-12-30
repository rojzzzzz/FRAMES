import { afterEach, expect, it } from 'vitest';
import { once } from 'node:events';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { AgentSessions, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { acquireHostLock } from '../src/server/host-lock';
import { fileSink, HostLog, type HostLogLine } from '../src/server/host-log';
import { launch } from '../src/server/host';
import { hostHeaders, must, cleanup, object, project  } from './helpers';

const lines = () => { const seen: HostLogLine[] = []; return { seen, log: new HostLog(line => { seen.push(line); }) }; };
const json = { 'Content-Type': 'application/json' };
let stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops) await stop(); stops = []; });

async function serve(options: { failSaves?: Error; open?: () => Promise<never>; log: HostLog }) {
  const folder = await project();
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>FRAMES</title>');
  let failing = false;
  const store = await ProjectStore.open(folder, (file, board) => failing && options.failSaves ? Promise.reject(options.failSaves) : writeAtomic(file, board), options.log);
  failing = true;
  const adapter = options.open && { agents: ['Planner'], open: options.open };
  const server = createBoardServer(store, 'log-test', folder, 'secret', adapter, {}, options.log);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected().catch(() => undefined);
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stops.push(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); await server.idleAgentTasks(); await store.idle(); await cleanup(folder); });
  return { url, store, folder, headers: { ...hostHeaders(server), Origin: url, 'X-Frames-Board': store.boardId } };
}

it('writes one JSON line per error with time, level, what was being done and the code', () => {
  const { seen, log } = lines();
  log.error('saving the board', Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ level: 'error', doing: 'saving the board', message: 'disk full', code: 'ENOSPC' });
  expect(new Date(must(seen[0], 'seen[0]').time).toISOString()).toBe(must(seen[0], 'seen[0]').time);
  expect(log.lastError).toEqual(seen[0]);
});

it('keeps secrets and file contents out of the line', () => {
  const { seen, log } = lines();
  log.error('a', new Error('Authorization: Bearer abc123secret failed'));
  log.error('b', new SyntaxError('Unexpected token } in JSON at position 4: {"private":"card text"}'));
  log.error('c', new Error('token ' + 'a1b2c3d4'.repeat(8) + ' rejected\nsecond line with more'));
  expect(seen.map(line => line.message)).toEqual(['Authorization=[hidden] failed', 'The file is not valid JSON.', 'token [hidden] rejected']);
});

it('appends JSON lines to .frames/logs/host.log and rotates to host.1.log at the size limit', async () => {
  const folder = await project();
  try {
    const log = new HostLog(fileSink(folder, 400));
    for (let n = 0; n < 6; n++) log.error('saving the board', new Error('failure number ' + n));
    const current = (await readFile(join(folder, '.frames', 'logs', 'host.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const older = (await readFile(join(folder, '.frames', 'logs', 'host.1.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(current[0]).toMatchObject({ level: 'error', doing: 'saving the board' });
    expect([...older, ...current].at(-1).message).toBe('failure number 5');
    expect(older.length).toBeGreaterThan(0);
    expect((await stat(join(folder, '.frames', 'logs', 'host.log'))).size).toBeLessThanOrEqual(400);
  } finally { await cleanup(folder); }
});

it('never throws when the log file cannot be written', async () => {
  const folder = await project();
  try {
    await mkdir(join(folder, '.frames'), { recursive: true });
    await writeFile(join(folder, '.frames', 'logs'), 'a file where the folder should be');
    expect(() => new HostLog(fileSink(folder)).error('saving the board', new Error('x'))).not.toThrow();
  } finally { await cleanup(folder); }
});

it('logs a failed save, counts it, and reports both on /api/health', async () => {
  const { seen, log } = lines();
  const { url, headers } = await serve({ log, failSaves: Object.assign(new Error('EBUSY: file is locked'), { code: 'EBUSY' }) });
  const saved = await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, ...json }, body: JSON.stringify({ id: 'c1', commands: [{ type: 'create', object: object('n') }] }) });
  expect(saved.status).toBe(503);
  expect(seen.at(-1)).toMatchObject({ level: 'error', doing: 'saving the board', code: 'EBUSY' });
  const health = await (await fetch(url + '/api/health', { headers })).json();
  expect(health).toMatchObject({ failedSaves: 1, agentQueue: { queued: 0, active: 0 }, lastError: { doing: 'saving the board', code: 'EBUSY' } });
});

it('logs an agent that fails to start and an agent task that fails', async () => {
  const { seen, log } = lines();
  const folder = await project();
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: object('origin') },
      { type: 'discuss', discussion: { id: 'discussion', objectId: 'origin', message: { id: 'one', text: 'First', mentions: [] } } },
      { type: 'reply', discussionId: 'discussion', message: { id: 'two', text: 'Second', mentions: [] } },
    ] });
    const adapter: AgentAdapter = { async open() { throw new Error('codex is not installed'); } };
    const sessions = new AgentSessions(store, adapter, log);
    expect(sessions.dispatch('Planner', { discussionId: 'discussion', requestId: 'one', payload: null }).status).toBe(202);
    await sessions.idle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ level: 'error', doing: 'running the Planner agent', message: 'The agent failed.' });
    const crashing = new AgentSessions(store, { async open() { return { async run() { throw new Error('runtime crashed'); } }; } }, log);
    crashing.dispatch('Planner', { discussionId: 'discussion', requestId: 'two', payload: null });
    await crashing.idle();
    expect(seen.at(-1)).toMatchObject({ doing: 'running the Planner agent', message: 'The agent failed.' });
  } finally { await cleanup(folder); }
});

it('logs a failed connection of an agent to the board', async () => {
  const { seen, log } = lines();
  const { url, headers } = await serve({ log, open: () => Promise.reject(new Error('unused')), failSaves: new Error('read-only folder') });
  expect(seen.at(-1)).toMatchObject({ level: 'error', doing: 'connecting the agents to the board', message: 'Could not save .frames/board.json. Check folder permissions and available disk space, then retry.' });
  expect((await (await fetch(url + '/api/health', { headers })).json()).lastError.doing).toBe('connecting the agents to the board');
});

it('reports no error on a quiet host', async () => {
  const { log } = lines();
  const { url, headers } = await serve({ log });
  expect(await (await fetch(url + '/api/health', { headers })).json()).toEqual({ lastError: null, failedSaves: 0, agentQueue: { queued: 0, active: 0 } });
});

it('logs a lock error with what was being done', async () => {
  const { seen, log } = lines();
  const folder = await project();
  try {
    await mkdir(join(folder, '.frames', 'server.guard'), { recursive: true });
    await expect(acquireHostLock(folder, { log })).rejects.toThrow();
    expect(seen.at(-1)).toMatchObject({ level: 'error', doing: 'taking the host lock' });
  } finally { await cleanup(folder); }
});

it('measures the size limit in bytes, not characters', async () => {
  const folder = await project();
  try {
    const log = new HostLog(fileSink(folder, 500));
    for (let n = 0; n < 4; n++) log.error('saving the board', new Error('é'.repeat(50)));
    expect((await stat(join(folder, '.frames', 'logs', 'host.log'))).size).toBeLessThanOrEqual(500);
  } finally { await cleanup(folder); }
});

it('keeps logging when the old log cannot be replaced', async () => {
  const folder = await project();
  try {
    await mkdir(join(folder, '.frames', 'logs', 'host.1.log'), { recursive: true });
    const log = new HostLog(fileSink(folder, 200));
    for (let n = 0; n < 5; n++) log.error('saving the board', new Error('failure number ' + n));
    const text = await readFile(join(folder, '.frames', 'logs', 'host.log'), 'utf8');
    expect(text).toContain('failure number 4');
    expect((await stat(join(folder, '.frames', 'logs', 'host.log'))).size).toBeLessThanOrEqual(400);
  } finally { await cleanup(folder); }
});

it('hides key, token, secret and password values', () => {
  const { seen, log } = lines();
  log.error('a', new Error('password=hunter2 and api_key: abc'));
  expect(must(seen[0], 'seen[0]').message).toBe('password=[hidden] and api_key=[hidden]');
});

it('ignores .frames/logs in git', async () => {
  const folder = await project();
  try {
    const host = await launch(folder, { noOpen: true });
    await host.stop();
    const ignored = await readFile(join(folder, '.frames', '.gitignore'), 'utf8');
    expect(ignored).toContain('logs/');
  } finally { await cleanup(folder); }
});

it('never lets card text quoted by an agent error reach the log or /api/health', async () => {
  const { seen, log } = lines();
  const folder = await project();
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: object('origin') },
      { type: 'discuss', discussion: { id: 'discussion', objectId: 'origin', message: { id: 'one', text: 'First', mentions: [] } } },
    ] });
    const secretText = 'Quarterly layoffs plan';
    const sessions = new AgentSessions(store, { async open() { throw new Error(`Cannot parse "${secretText}" sk-ant-api03-abc`); } }, log);
    sessions.dispatch('Planner', { discussionId: 'discussion', requestId: 'one', payload: null });
    await sessions.idle();
    expect(JSON.stringify(seen)).not.toMatch(/Quarterly|sk-ant/);
    expect(seen[0]).toMatchObject({ doing: 'running the Planner agent', message: 'The agent failed.' });
  } finally { await cleanup(folder); }
});

it('never shows the agent secret on /api/health, even in a logged error', async () => {
  const { log } = lines();
  log.hide('secret');
  const { url, headers } = await serve({ log, failSaves: new Error('write failed with Authorization: Bearer secret and secret') });
  await fetch(url + '/api/commands', { method: 'POST', headers: { ...headers, Origin: url, ...json }, body: '{"id":"x","commands":[{"type":"create","object":{"id":"a"}}]}' });
  log.error('x', new Error('the agent secret is secret'));
  expect(await (await fetch(url + '/api/health', { headers })).text()).not.toMatch(/Bearer secret|is secret/);
});

it('logs a failed publish and a failed release of the host lock', async () => {
  const { seen, log } = lines();
  const folder = await project();
  try {
    const owned = await acquireHostLock(folder, { log });
    if (owned.reused) throw new Error('expected to own the lock');
    await mkdir(join(folder, '.frames', 'server.lock.pending'));
    await expect(owned.ready('http://127.0.0.1:1/')).rejects.toThrow();
    expect(seen.at(-1)).toMatchObject({ doing: 'publishing the host lock' });
    await rm(join(folder, '.frames', 'server.lock'), { force: true });
    await mkdir(join(folder, '.frames', 'server.lock'));
    await expect(owned.release()).rejects.toThrow();
    expect(seen.at(-1)).toMatchObject({ doing: 'releasing the host lock' });
  } finally { await cleanup(folder); }
});

it('logs a failed Share link in host.log', async () => {
  const folder = await project();
  try {
    const host = await launch(folder, { noOpen: true, share: true, warn: () => {}, funnel: () => Promise.reject(new Error('Sign in to Tailscale.')) });
    await host.stop();
    const line = JSON.parse(must((await readFile(join(folder, '.frames', 'logs', 'host.log'), 'utf8')).trim().split(String.fromCharCode(10))[0], '(await readFile(join(folder, \'.frames\', \'logs\', \'host.log\'), \'utf8\')).trim().split(String.fromCharCo'));
    expect(line).toMatchObject({ level: 'error', doing: 'sharing the board publicly', message: 'Sign in to Tailscale.' });
  } finally { await cleanup(folder); }
});

it('bounds what it says was being done when a request fails', async () => {
  const { seen, log } = lines();
  const { url, headers } = await serve({ log });
  await fetch(url + '/api/html-apps/' + 'x'.repeat(100) + '/1/' + 'a'.repeat(64), { method: 'PUT', headers, body: '{}' });
  expect(seen.every(line => line.doing.length <= 80)).toBe(true);
});
