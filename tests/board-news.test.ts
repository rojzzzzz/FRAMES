import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTimeout as wait } from 'node:timers/promises';
import type { Board } from '../src/domain/board';
import { historyMark } from '../src/domain/board-update';
import { host as startBoard } from './board-host';
import { cleanup, object, project } from './helpers';

let folder: string, board: Awaited<ReturnType<typeof startBoard>>;
beforeEach(async () => { folder = await project('Board news '); board = await startBoard(folder); });
afterEach(async () => { await board.stop(); await cleanup(folder); });

const save = (id: string) => fetch(board.local + '/api/commands', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': board.store.boardId },
  body: JSON.stringify({ id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] }),
});
/** The poll an open board makes with the news it last heard. */
const poll = (held: Board, news?: string, signal?: AbortSignal) => fetch(`${board.local}/api/board?${new URLSearchParams({
  board: held.id, after: String(held.revision), history: historyMark(held), ...news === undefined ? {} : { news },
})}`, signal ? { signal } : {});
/** When `promise` settles, in milliseconds from now. */
const timed = async <T>(promise: Promise<T>) => { const start = performance.now(); const value = await promise; return { value, ms: performance.now() - start }; };

it('names the news of every answer, and answers a board without news at once as before', async () => {
  const first = await poll(board.store.read());
  expect(first.status).toBe(204);
  expect(first.headers.get('X-Frames-News')).toMatch(/^[0-9a-f]{16}$/);
  expect((await poll(board.store.read())).headers.get('X-Frames-News')).toBe(first.headers.get('X-Frames-News'));
});

it('holds a poll that has heard the latest news until the board changes, then answers with the change', async () => {
  await save('one');
  const held = board.store.read(), news = (await poll(held)).headers.get('X-Frames-News')!;
  const waiting = timed(poll(held, news));
  await wait(300);
  await save('two');
  const { value: answer, ms } = await waiting;
  expect(answer.status).toBe(200);
  expect(ms).toBeGreaterThanOrEqual(250);
  expect((await answer.json() as Board).history.map(entry => entry.id)).toEqual(['add-two']);
  expect(answer.headers.get('X-Frames-News')).not.toBe(news);
});

it('answers a held poll at once when something other than the board changes', async () => {
  const held = board.store.read(), news = (await poll(held)).headers.get('X-Frames-News')!;
  const waiting = timed(poll(held, news));
  await wait(200);
  board.store.effects.play('confetti', 'Host');
  const { value: answer, ms } = await waiting;
  expect(answer.status).toBe(204);
  expect(ms).toBeLessThan(2000);
  expect(answer.headers.get('X-Frames-Effect')).toContain('confetti');
});

it('answers at once a poll whose news is old', async () => {
  const held = board.store.read();
  const { value: answer, ms } = await timed(poll(held, 'an old news'));
  expect(answer.status).toBe(204);
  expect(ms).toBeLessThan(1000);
});

it('answers a held poll with no news after a few seconds, so the browser knows the host is there', async () => {
  const held = board.store.read(), news = (await poll(held)).headers.get('X-Frames-News')!;
  const { value: answer, ms } = await timed(poll(held, news));
  expect(answer.status).toBe(204);
  expect(answer.headers.get('X-Frames-News')).toBe(news);
  expect(ms).toBeGreaterThan(1500);
  expect(ms).toBeLessThan(8000);
});

it('stops waiting for a browser that went away', async () => {
  const held = board.store.read(), news = (await poll(held)).headers.get('X-Frames-News')!;
  const gone = new AbortController();
  const waiting = poll(held, news, gone.signal).catch(() => 'aborted');
  await wait(100);
  gone.abort();
  expect(await waiting).toBe('aborted');
  await expect.poll(() => board.store.news.waiting).toBe(0);
});

it('holds at most four polls of one browser, so its other requests always find a connection', async () => {
  const held = board.store.read(), news = (await poll(held)).headers.get('X-Frames-News')!;
  const gone = new AbortController();
  const waiting = Array.from({ length: 4 }, () => poll(held, news, gone.signal).catch(() => 'aborted'));
  await expect.poll(() => board.store.news.waiting).toBe(4);
  const { value: fifth, ms } = await timed(poll(held, news));
  expect(fifth.status).toBe(204);
  expect(ms).toBeLessThan(1000);
  gone.abort();
  await Promise.all(waiting);
  await expect.poll(() => board.store.news.waiting).toBe(0);
  const again = timed(poll(held, news));
  await expect.poll(() => board.store.news.waiting).toBe(1);
  await save('wake');
  expect((await again).value.status).toBe(200);
});
