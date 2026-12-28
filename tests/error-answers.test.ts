import { afterEach, expect, it } from 'vitest';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HostLog, type HostLogLine } from '../src/server/host-log';
import { host } from './board-host';
import { cleanup, project } from './helpers';

let done: (() => Promise<void>)[] = [];
afterEach(async () => { for (const step of done.reverse()) await step(); done = []; });

async function shared() {
  const folder = await project('Private folder '), seen: HostLogLine[] = [];
  const board = await host(folder, new HostLog(line => seen.push(line)));
  done.push(() => cleanup(folder), board.stop);
  const guest = await board.join();
  return { folder, board, guest, seen };
}

it('does not tell a guest where the project is when the host cannot write a file', async () => {
  const { folder, guest, seen } = await shared();
  // A file where the folder belongs: every write below it fails.
  await writeFile(join(folder, '.frames', 'read-mentions'), 'in the way');
  const answer = await guest.post('/api/read-mentions', []);
  expect(answer.status).toBe(503);
  expect(await answer.json()).toEqual({ error: 'The FRAMES host could not complete the request.' });
  expect(seen).toMatchObject([{ doing: 'answering POST marks-add' }]);
});

it('answers that there is no such page for an address too long to be one', async () => {
  const { board, seen } = await shared();
  const answer = await fetch(`${board.local}/${'a'.repeat(33_000)}`, { headers: { 'X-Forwarded-For': '203.0.113.7' } });
  expect([answer.status, await answer.json()]).toEqual([404, { error: 'Not found.' }]);
  expect(seen).toEqual([]);
});

it('says the host failed, and logs it, when a file it saved is damaged', async () => {
  const { folder, board, guest, seen } = await shared();
  await board.store.change({ id: 'seed', commands: [{ type: 'discuss', discussion: { id: 'talk', objectId: null, message: { id: 'hello', text: 'Hello', mentions: [] } } }] });
  await guest.post('/api/read-mentions', ['hello']);
  const [file] = await readdir(join(folder, '.frames', 'read-mentions'));
  await writeFile(join(folder, '.frames', 'read-mentions', file!), '["hel');
  expect(await guest.get('/api/read-mentions')).toEqual({ error: 'The FRAMES host could not complete the request.' });
  expect(seen).toMatchObject([{ doing: 'answering GET marks-read', message: 'The file is not valid JSON.' }]);
});

it('still says what is wrong with a board change that is not JSON', async () => {
  const { guest, seen } = await shared();
  const answer = await guest.postText('/api/commands', '{"id":');
  expect([answer.status, await answer.json()]).toEqual([400, { error: 'The board change is not valid JSON.' }]);
  expect(seen).toEqual([]);
});
