import { afterEach, expect, it } from 'vitest';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBoardServer } from '../src/server/http';
import { AgentSessions, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { acquireHostLock } from '../src/server/host-lock';
import { fileSink, HostLog, type HostLogLine } from '../src/server/host-log';
import { cleanup, object, project } from './helpers';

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
  return { url, store, folder, headers: { Origin: url, 'X-Frames-Board': store.boardId } };
}

it('writes one JSON line per error with time, level, what was being done and the code', () => {
  const { seen, log } = lines();
  log.error('saving the board', Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ level: 'error', doing: 'saving the board', message: 'disk full', code: 'ENOSPC' });
  expect(new Date(seen[0].time).toISOString()).toBe(seen[0].time);
  expect(log.lastError).toEqual(seen[0]);
});

it('keeps secrets and file contents out of the line', () => {
  const { seen, log } = lines();
  log.error('a', new Error('Authorization: Bearer abc123secret failed'));
  log.error('b', new SyntaxError('Unexpected token } in JSON at position 4: {"private":"card text"}'));
  log.error('c', new Error('token ' + 'a1b2c3d4'.repeat(8) + ' rejected\nsecond line with more'));
  expect(seen.map(line => line.message)).toEqual(['Authorization: Bearer [hidden] failed', 'The file is not valid JSON.', 'token [hidden] rejected']);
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
  const health = await (await fetch(url + '/api/health')).json();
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
    expect(seen[0]).toMatchObject({ level: 'error', doing: 'running the Planner agent', message: 'codex is not installed' });
    const crashing = new AgentSessions(store, { async open() { return { async run() { throw new Error('runtime crashed'); } }; } }, log);
    crashing.dispatch('Planner', { discussionId: 'discussion', requestId: 'two', payload: null });
    await crashing.idle();
    expect(seen.at(-1)).toMatchObject({ doing: 'running the Planner agent', message: 'runtime crashed' });
  } finally { await cleanup(folder); }
});

it('logs a failed connection of an agent to the board', async () => {
  const { seen, log } = lines();
  const { url } = await serve({ log, open: () => Promise.reject(new Error('unused')), failSaves: new Error('read-only folder') });
  expect(seen.at(-1)).toMatchObject({ level: 'error', doing: 'connecting the agents to the board', message: 'Could not save .frames/board.json. Check folder permissions and available disk space, then retry.' });
  expect((await (await fetch(url + '/api/health')).json()).lastError.doing).toBe('connecting the agents to the board');
});

it('reports no error on a quiet host', async () => {
  const { log } = lines();
  const { url } = await serve({ log });
  expect(await (await fetch(url + '/api/health')).json()).toEqual({ lastError: null, failedSaves: 0, agentQueue: { queued: 0, active: 0 } });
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
