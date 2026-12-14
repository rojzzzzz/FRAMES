import { afterEach, expect, it } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SharedStates } from '../src/server/shared-state';
import { cleanup, project } from './helpers';

const card = { objectId: 'poll', incarnation: 3 };
let folders: string[] = [];
afterEach(async () => { for (const folder of folders) await cleanup(folder); folders = []; });
async function states(now = () => 1000) {
  const folder = await project();
  folders.push(folder);
  return { folder, states: new SharedStates(folder, 'board-1', now) };
}
const rejection = (status: number, message: string) => expect.objectContaining({ status, message });

it('keeps each key on its own, so a later write to one key leaves the others', async () => {
  const { states: shared } = await states();
  await shared.write(card, 'ann', { key: 'question', value: 'Pick a name' });
  await shared.write(card, 'bob', { key: 'round', value: 2 });
  await shared.write(card, 'bob', { key: 'round', value: 3 });
  expect(await shared.read(card)).toEqual({ revision: 3, keys: { question: 'Pick a name', round: 3 }, owned: {} });
});

it('keeps each participant\'s own value apart, and a participant can only write their own', async () => {
  const { states: shared } = await states();
  await shared.write(card, 'ann', { mine: true, value: 'Ada' });
  await shared.write(card, 'bob', { mine: true, value: 'Grace' });
  await shared.write(card, 'ann', { mine: true, value: 'Hopper' });
  expect((await shared.read(card)).owned).toEqual({ ann: 'Hopper', bob: 'Grace' });
  await expect(shared.write(card, 'ann', JSON.parse('{"mine":true,"participant":"bob","value":"x"}'))).rejects.toEqual(rejection(400, 'This change to shared data is not valid.'));
  expect((await shared.read(card)).owned).toEqual({ ann: 'Hopper', bob: 'Grace' });
});

it('removes a key or an own value when its new value is nothing', async () => {
  const { states: shared } = await states();
  await shared.write(card, 'ann', { key: 'a', value: 1 });
  await shared.write(card, 'ann', { mine: true, value: 1 });
  await shared.write(card, 'ann', { key: 'a' });
  await shared.write(card, 'ann', { mine: true });
  expect(await shared.read(card)).toEqual({ revision: 4, keys: {}, owned: {} });
});

it('keeps a key named like an object property as plain data', async () => {
  const { states: shared } = await states();
  await shared.write(card, 'ann', { key: '__proto__', value: { polluted: true } });
  const view = await shared.read(card);
  expect(Object.hasOwn(view.keys, '__proto__')).toBe(true);
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
});

it.each([
  [{}], [{ key: '' }], [{ key: 'x'.repeat(129), value: 1 }], [{ key: 5, value: 1 }], [{ key: 'a', mine: true, value: 1 }], [{ mine: false, value: 1 }], ['text'], [null],
])('refuses a write that is not a key or an own value: %j', async input => {
  const { states: shared } = await states();
  await expect(shared.write(card, 'ann', input as never)).rejects.toEqual(rejection(400, 'This change to shared data is not valid.'));
});

it('refuses a write that takes a card past 64 KiB of JSON and keeps what was there', async () => {
  let time = 0;
  const { states: shared } = await states(() => (time += 1000));
  await shared.write(card, 'ann', { key: 'big', value: 'x'.repeat(60 * 1024) });
  await expect(shared.write(card, 'ann', { key: 'more', value: 'y'.repeat(8 * 1024) })).rejects.toEqual(rejection(413, 'A card can keep up to 64 KiB of shared data.'));
  expect(Object.keys((await shared.read(card)).keys)).toEqual(['big']);
  await shared.write(card, 'ann', { key: 'big', value: 'x'.repeat(100) });
  await shared.write(card, 'ann', { key: 'more', value: 'y'.repeat(8 * 1024) });
  expect(Object.keys((await shared.read(card)).keys)).toEqual(['big', 'more']);
});

it('drops a participant\'s 11th write within a second with an error, and lets them write again a second later', async () => {
  let time = 5000;
  const { states: shared } = await states(() => time);
  for (let n = 1; n <= 10; n++) await shared.write(card, 'ann', { key: 'n', value: n });
  await expect(shared.write(card, 'ann', { key: 'n', value: 11 })).rejects.toEqual(rejection(429, 'A card can make 10 changes a second. Wait a moment and try again.'));
  expect((await shared.read(card)).keys).toEqual({ n: 10 });
  await shared.write(card, 'bob', { key: 'other', value: 1 });
  await shared.write({ objectId: 'wheel', incarnation: 1 }, 'ann', { key: 'n', value: 1 });
  time += 1000;
  await shared.write(card, 'ann', { key: 'n', value: 12 });
  expect((await shared.read(card)).keys).toEqual({ n: 12, other: 1 });
});

it('survives a restart of the host', async () => {
  const { folder, states: shared } = await states();
  await shared.write(card, 'ann', { key: 'k', value: [1, { two: 2 }] });
  await shared.write(card, 'ann', { mine: true, value: 'v' });
  const restarted = new SharedStates(folder, 'board-1');
  expect(await restarted.read(card)).toEqual({ revision: 2, keys: { k: [1, { two: 2 }] }, owned: { ann: 'v' } });
  expect(await restarted.read({ objectId: 'poll', incarnation: 4 })).toEqual({ revision: 0, keys: {}, owned: {} });
});

it('lives in .frames/shared-state, board data a repository keeps', async () => {
  const { folder, states: shared } = await states();
  await shared.write(card, 'ann', { key: 'k', value: 1 });
  const files = await readdir(join(folder, '.frames', 'shared-state'));
  expect(files).toHaveLength(1);
  expect(JSON.parse(await readFile(join(folder, '.frames', 'shared-state', files[0]!), 'utf8'))).toMatchObject({ objectId: 'poll', incarnation: 3, revision: 1 });
});

it('removes the store of a card that is no longer on the board, and does not bring it back', async () => {
  const { folder, states: shared } = await states();
  await shared.write(card, 'ann', { key: 'k', value: 1 });
  await shared.write({ objectId: 'wheel', incarnation: 1 }, 'ann', { key: 'k', value: 2 });
  await shared.keepOnly([{ objectId: 'wheel', incarnation: 1 }]);
  expect(await readdir(join(folder, '.frames', 'shared-state'))).toHaveLength(1);
  expect(await shared.read(card)).toEqual({ revision: 0, keys: {}, owned: {} });
  // The card comes back, as an undone removal does, with the same object and incarnation.
  expect(await new SharedStates(folder, 'board-1').read(card)).toEqual({ revision: 0, keys: {}, owned: {} });
  expect((await shared.read({ objectId: 'wheel', incarnation: 1 })).keys).toEqual({ k: 2 });
});

it('refuses a write for a card that has left the board, so it cannot bring its store back', async () => {
  const { folder, states: shared } = await states();
  await expect(shared.write(card, 'ann', { key: 'k', value: 1 }, () => false)).rejects.toEqual(rejection(404, 'Not found.'));
  expect(await readdir(join(folder, '.frames')).catch(() => [])).not.toContain('shared-state');
});

it('tells every reader that something changed with a version that differs after each write and each restart', async () => {
  const { folder, states: shared } = await states();
  const first = shared.version;
  await shared.write(card, 'ann', { key: 'k', value: 1 });
  expect(shared.version).not.toBe(first);
  expect(new SharedStates(folder, 'board-1').version).not.toBe(first);
});
