import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { host as startBoard } from './board-host';
import { cleanup, project } from './helpers';

let folder: string, board: Awaited<ReturnType<typeof startBoard>>;
beforeEach(async () => {
  folder = await project('Guest access ');
  board = await startBoard(folder);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await board.stop();
  await cleanup(folder);
});

/** The poll an open board makes when it already has the latest revision. */
const idlePoll = () => `/api/board?board=${board.store.boardId}&after=${board.store.revision}`;
/** A guest's browser: what it sends, and the participant the host knows it as. */
async function guest() {
  const browser = await board.join();
  const headers = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7', Cookie: browser.cookie };
  const id = 'browser-' + createHash('sha256').update(browser.cookie.split('=')[1]!).digest('hex');
  const poll = () => fetch(board.local + idlePoll(), { headers });
  return { ...browser, headers, id, poll };
}
const note = (id: string) => ({ id, commands: [{ type: 'create', object: { id, type: 'sticky', content: { text: 'Note' }, geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 }, style: { fill: '#fff2a8', stroke: '#e0c94d', color: '#1f1f1f' }, parent: null } }] });

it('answers a guest’s idle poll without copying the board', async () => {
  const ana = await guest();
  const copies = vi.spyOn(globalThis, 'structuredClone');

  expect((await ana.poll()).status).toBe(204);

  expect(copies).not.toHaveBeenCalled();
});

it('plays a guest’s effect without copying the board', async () => {
  const ana = await guest();
  const copies = vi.spyOn(globalThis, 'structuredClone');

  expect((await ana.post('/api/effects', { kind: 'confetti' })).status).toBe(200);

  expect(copies).not.toHaveBeenCalled();
});

it('refuses a change from a browser that has not joined', async () => {
  const stranger = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7', Cookie: 'frames_browser=11111111-2222-3333-4444-555555555555', Origin: 'https://board.example.ts.net', 'X-Frames-Board': board.store.boardId, 'Content-Type': 'application/json' };

  const response = await fetch(board.local + '/api/commands', { method: 'POST', headers: stranger, body: JSON.stringify(note('stranger-note')) });

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'Join the board before making changes.' });
});

it('lets a guest removed from the member list keep saving, as before: removal hides a name and takes no access', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const ana = await guest();
    await ana.poll();
    vi.setSystemTime(Date.now() + 60_000);
    expect(await (await board.remove([ana.id])).json()).toMatchObject({ removed: [ana.id] });

    expect((await ana.post('/api/commands', note('after-removal'))).status).toBe(200);
    expect((await ana.poll()).status).toBe(204);
    expect(await board.removedOnPoll()).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it('refuses a change once the guest is no longer a participant', async () => {
  const ana = await guest();
  // The local address turns this browser's participant into the Host.
  await board.store.adoptHostBrowser(ana.id);

  const response = await ana.post('/api/commands', note('after-adoption'));

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'Join the board before making changes.' });
});

it('keeps serving a guest whose connection dropped mid-poll', async () => {
  const ana = await guest();
  await new Promise<void>(resolve => {
    const dropped = request(board.local + idlePoll(), { headers: ana.headers, agent: false });
    dropped.on('error', () => {});
    dropped.on('close', () => resolve());
    // Hang up once the request is on its way, without waiting for the answer.
    dropped.end(() => { dropped.destroy(); });
  });

  expect((await ana.poll()).status).toBe(204);
  expect((await ana.post('/api/commands', note('after-drop'))).status).toBe(200);
});
