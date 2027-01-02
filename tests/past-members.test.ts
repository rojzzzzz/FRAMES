import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { host as startBoard } from './board-host';
import { agentSecret } from '../src/server/agent-secret';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { cleanup, project } from './helpers';

/** The clock presence reads: each test moves it, so no test waits for someone to go offline. */
const start = Date.parse('2030-01-10T12:00:00.000Z');
const at = (seconds: number) => vi.setSystemTime(new Date(start + seconds * 1000));
let folder: string, board: Awaited<ReturnType<typeof startBoard>>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  folder = await project('Past members ');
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

it('lists a guest whose board stopped polling as past, with when they were last seen, and one still polling as online', async () => {
  const bruno = await guest('Bruno'), ana = await guest('Ana');
  at(60);
  await ana.poll();

  expect(await board.members()).toEqual({ online: [ana.id], past: [{ id: bruno.id, lastSeen: '2030-01-10T12:00:00.000Z' }] });
});

it('counts a guest as online for 15 seconds after their last poll', async () => {
  const bruno = await guest('Bruno');
  at(14);
  expect((await board.members() as { online: string[] }).online).toEqual([bruno.id]);
  // Still online at that moment, so the removal keeps them.
  expect(await (await board.remove([bruno.id])).json()).toMatchObject({ removed: [], kept: [bruno.id] });

  at(16);
  expect((await board.members() as { online: string[] }).online).toEqual([]);
});

const past = async () => (await board.members() as { past: { id: string }[] }).past.map(member => member.id);
/** Stops the host and starts it again on the same project, as quitting and reopening FRAMES does. */
async function restart() {
  await board.stop();
  await board.store.idle();
  board = await startBoard(folder);
}

it('removes past members, keeps whoever is online at that moment and never the host', async () => {
  const bruno = await guest('Bruno'), carla = await guest('Carla');
  at(60);
  // Carla reconnects after the Host chose who to remove, before the removal runs.
  await carla.poll();

  const response = await board.remove([bruno.id, carla.id, board.store.ownerId, 'nobody']);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ removed: [bruno.id], kept: [carla.id], online: [carla.id], past: [] });
  expect(await board.removedOnPoll()).toEqual([bruno.id]);
  // Their name and icon stay on the board for everything they made, and stay taken.
  expect(board.store.participants[bruno.id]?.name).toBe('Bruno');
});

it('keeps a removal and each last-seen time after the host restarts, with nobody online until they poll', async () => {
  const bruno = await guest('Bruno'), diego = await guest('Diego');
  at(60);
  await board.remove([bruno.id]);
  await restart();

  expect(await board.removedOnPoll()).toEqual([bruno.id]);
  expect(await board.members()).toEqual({ online: [], past: [{ id: diego.id, lastSeen: '2030-01-10T12:00:00.000Z' }] });
});

it('keeps the time of the last poll across a restart, not only the last one it had written', async () => {
  const bruno = await guest('Bruno');
  at(30);
  await bruno.poll();
  await restart();

  expect(await board.members()).toEqual({ online: [], past: [{ id: bruno.id, lastSeen: '2030-01-10T12:00:30.000Z' }] });
});

it('leaves the member list as it was when the removal cannot be saved', async () => {
  const bruno = await guest('Bruno');
  at(60);
  // A folder where the file belongs, so it cannot be replaced.
  const file = join(folder, '.frames', 'members.json');
  await board.store.idle();
  await rm(file, { force: true });
  await mkdir(file);

  const response = await board.remove([bruno.id]);

  expect(response.status).not.toBe(200);
  expect(await response.json()).toEqual({ error: 'Could not save the member list. Check folder permissions and available disk space, then retry.' });
  expect(await past()).toEqual([bruno.id]);
  expect(await board.removedOnPoll()).toEqual([]);
});

it('brings a removed guest back as themselves when the same browser opens the board again', async () => {
  const bruno = await guest('Bruno');
  const { name, icon } = board.store.participants[bruno.id]!;
  at(60);
  await board.remove([bruno.id]);

  at(120);
  const back = await guest('Bruno', bruno.cookie);

  expect(back.id).toBe(bruno.id);
  expect(await board.removedOnPoll()).toEqual([]);
  expect(await board.members()).toEqual({ online: [bruno.id], past: [] });
  expect(board.store.participants[bruno.id]).toMatchObject({ name, icon });
  expect(Object.values(board.store.participants).filter(participant => participant.name === 'Bruno')).toHaveLength(1);
});

it('writes a last-seen time at most once a minute while the host runs', async () => {
  const bruno = await guest('Bruno');
  /** What a host that was killed now would find again. */
  const written = async () => (JSON.parse(await readFile(join(folder, '.frames', 'members.json'), 'utf8')) as { lastSeen: Record<string, string> }).lastSeen[bruno.id];
  await vi.waitFor(async () => expect(await written()).toBe('2030-01-10T12:00:00.000Z'));
  at(30);
  await bruno.poll();
  // Long enough for a write to land, had this poll started one.
  await delay(200);
  expect(await written()).toBe('2030-01-10T12:00:00.000Z');

  at(90);
  await bruno.poll();
  await vi.waitFor(async () => expect(await written()).toBe('2030-01-10T12:01:30.000Z'));
});

it('lists past members by who was here most recently, and never an agent or the host', async () => {
  await board.store.change({ id: 'agent', commands: [{ type: 'rename', participantId: 'agent-codex', name: 'Codex' }] }, 'agent-codex', { name: 'Codex', kind: 'agent' });
  const bruno = await guest('Bruno');
  at(20);
  const carla = await guest('Carla');
  // The host's own polls never list the host.
  await fetch(board.local + '/api/board');
  at(60);

  expect(await past()).toEqual([carla.id, bruno.id]);
  expect((await board.members() as { online: string[] }).online).toEqual([]);
});

it('takes the last change someone made as when they were last seen, when no poll of theirs was recorded', async () => {
  vi.setSystemTime(new Date('2030-01-02T08:00:00.000Z'));
  await board.store.change({ id: 'old', commands: [{ type: 'rename', participantId: 'browser-old', name: 'Before this feature' }] }, 'browser-old');
  at(0);

  expect(await board.members()).toEqual({ online: [], past: [{ id: 'browser-old', lastSeen: '2030-01-02T08:00:00.000Z' }] });
});

it('refuses a list that is not a list of members', async () => {
  const response = await fetch(board.local + '/api/members/remove', { method: 'POST', headers: { 'X-Frames-Board': board.store.boardId, Origin: board.local }, body: '{"ids":"everyone"}' });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'List the members to remove.' });
});

it('tells a guest only the Host may see or remove past members, and removes no one', async () => {
  const bruno = await guest('Bruno'), mallory = await guest('Mallory');
  at(60);

  const refused = await mallory.post('/api/members/remove', { ids: [bruno.id] });

  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: 'Only the host can remove past members.' });
  expect(await mallory.get('/api/members')).toEqual({ error: 'Only the host can remove past members.' });
  expect(await board.removedOnPoll()).toEqual([]);
});

it('keeps the list of who was here out of git', async () => {
  await agentSecret(folder);
  expect((await readFile(join(folder, '.frames', '.gitignore'), 'utf8')).split(/\r?\n/)).toContain('members.json');
});

it('opens a board whose list of who was here is damaged, and lists past members from the board', async () => {
  const bruno = await guest('Bruno');
  await board.stop();
  await board.store.idle();
  await writeFile(join(folder, '.frames', 'members.json'), JSON.stringify({ boardId: board.store.boardId, lastSeen: { [bruno.id]: 'long ago' }, removed: 7 }));
  board = await startBoard(folder);

  expect(await past()).toEqual([bruno.id]);
  expect((await board.remove([bruno.id])).status).toBe(200);
});

it('says when the next person online goes offline unless they ask again', async () => {
  expect(board.store.members.nextChange()).toBeUndefined();
  const ana = await guest('Ana');
  at(5);
  await guest('Bruno');
  expect(board.store.members.nextChange()).toBe(start + 15_000);
  at(10);
  await ana.poll();
  expect(board.store.members.nextChange()).toBe(start + 20_000);
  at(30);
  expect(board.store.members.nextChange()).toBeUndefined();
});
