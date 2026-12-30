import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { host as startBoard } from './board-host';
import { cleanup, project } from './helpers';

/** The clock presence reads: each test moves it, so no test waits for someone to go offline. */
const start = Date.parse('2030-01-10T12:00:00.000Z');
const at = (seconds: number) => vi.setSystemTime(new Date(start + seconds * 1000));
let folder: string, board: Awaited<ReturnType<typeof startBoard>>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  folder = await project('Presence ');
  board = await startBoard(folder);
});
afterEach(async () => {
  await board.stop();
  vi.useRealTimers();
  await cleanup(folder);
});

/** A Share-link guest who joined as `name`, and whose open board is one `poll()` per call. */
async function guest(name: string, cookie?: string) {
  const browser = await board.join(cookie);
  const { id } = await browser.get('/api/me') as { id: string };
  if (cookie === undefined) await browser.post('/api/commands', { id: 'name-' + id, commands: [{ type: 'rename', participantId: id, name }] });
  const poll = () => browser.get('/api/board');
  await poll();
  return { ...browser, id, poll };
}

it('names who has the board open on the poll every board makes, whoever arrived last first', async () => {
  const bruno = await guest('Bruno');
  at(1);
  const ana = await guest('Ana');
  expect(await board.onlineOnPoll()).toEqual([ana.id, bruno.id]);

  // Another poll from Bruno, from the same tab or a second one, neither repeats nor moves them.
  at(2);
  await (await guest('Bruno', bruno.cookie)).poll();
  expect(await board.onlineOnPoll()).toEqual([ana.id, bruno.id]);
});

it('counts the Host while their open board polls, not a script reading the board', async () => {
  const bruno = await guest('Bruno');
  expect(await board.onlineOnPoll()).toEqual([bruno.id]);

  at(1);
  await fetch(`${board.local}/api/board?board=${board.store.boardId}&after=0`);
  expect(await board.onlineOnPoll()).toEqual([bruno.id]);

  await fetch(`${board.local}/api/board?board=${board.store.boardId}&after=0`, { headers: board.headers });

  expect(await board.onlineOnPoll()).toEqual([board.store.ownerId, bruno.id]);
});

it('drops someone 15 seconds after their last poll, and they arrive anew when they come back', async () => {
  const bruno = await guest('Bruno');
  at(1);
  const ana = await guest('Ana');
  at(14);
  await ana.poll();
  expect(await board.onlineOnPoll()).toEqual([ana.id, bruno.id]);

  at(16);
  expect(await board.onlineOnPoll()).toEqual([ana.id]);

  at(20);
  await bruno.poll();
  expect(await board.onlineOnPoll()).toEqual([bruno.id, ana.id]);
});

it('forgets who was online when the host restarts, until their boards poll again', async () => {
  const bruno = await guest('Bruno');
  const ana = await guest('Ana');
  await board.stop();
  await board.store.idle();
  board = await startBoard(folder);
  expect(await board.onlineOnPoll()).toEqual([]);

  at(1);
  await (await guest('Ana', ana.cookie)).poll();

  expect(await board.onlineOnPoll()).toEqual([ana.id]);
  expect(await board.onlineOnPoll()).not.toContain(bruno.id);
});

it('never names someone removed from the member list, until they open the board again', async () => {
  const bruno = await guest('Bruno');
  at(60);
  await board.remove([bruno.id]);
  expect(await board.onlineOnPoll()).toEqual([]);

  await (await guest('Bruno', bruno.cookie)).poll();

  expect(await board.onlineOnPoll()).toEqual([bruno.id]);
});
