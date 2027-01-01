import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { brotliCompress } from 'node:zlib';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { historyMark, joinUpdate } from '../src/domain/board-update';
import { host as startBoard } from './board-host';
import { cleanup, object, project } from './helpers';

vi.mock('node:zlib', async original => {
  const zlib = await original<typeof import('node:zlib')>();
  return { ...zlib, brotliCompress: vi.fn(zlib.brotliCompress) };
});

let folder: string, board: Awaited<ReturnType<typeof startBoard>>;
beforeEach(async () => { folder = await project('Board update '); board = await startBoard(folder); });
afterEach(async () => { await board.stop(); await cleanup(folder); });

const save = (id: string, headers: Record<string, string> = {}) => fetch(board.local + '/api/commands', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': board.store.boardId, ...headers },
  body: JSON.stringify({ id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] }),
});
/** The poll an open board makes, whose last change is the one `held` ends with. */
const poll = (held: Board) => fetch(`${board.local}/api/board?${new URLSearchParams({ board: held.id, after: String(held.revision), history: historyMark(held) })}`, { headers: { 'Accept-Encoding': 'br' } });
const changes = (text: string) => (JSON.parse(text) as Board).history.map(entry => entry.id);

it('answers an open board with only the changes it does not have', async () => {
  await save('one');
  const held = board.store.read();
  await save('two');

  const text = await (await poll(held)).text();
  expect(changes(text)).toEqual(['add-two']);
  expect(joinUpdate(text, held)).toEqual(board.store.read());
  expect((await poll(board.store.read())).status).toBe(204);
});

it('answers a save with only the changes the browser did not have, others included', async () => {
  await save('one');
  const held = board.store.read();
  await save('theirs');

  const text = await (await save('mine', { 'X-Frames-History': encodeURIComponent(historyMark(held)) })).text();
  expect(changes(text)).toEqual(['add-theirs', 'add-mine']);
  expect(joinUpdate(text, held)).toEqual(board.store.read());
});

it('gives everyone who does not ask for the changes alone the whole board', async () => {
  await save('one');
  const saved = await (await save('two')).text();
  expect(JSON.parse(saved)).toEqual(board.store.read());
  for (const address of ['/api/board', `/api/board?board=${board.store.boardId}&after=1`]) {
    expect(await (await fetch(board.local + address)).json()).toEqual(board.store.read());
  }
});

it.each(['%', '%E0%A4%A', ''])('saves and answers with the whole board for the unreadable mark %j', async mark => {
  const response = await save('one', { 'X-Frames-History': mark });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(board.store.read());
});

it('sends the whole board after board.json was restored to an earlier copy and changed since', async () => {
  const file = join(folder, '.frames', 'board.json');
  await save('one');
  const copy = await readFile(file, 'utf8');
  await save('two'); await save('three');
  const held = board.store.read();

  await board.stop();
  await writeFile(file, copy);
  board = await startBoard(folder);
  for (const id of ['four', 'five', 'six']) await save(id);

  const text = await (await poll(held)).text();
  expect(changes(text)).toEqual(['add-one', 'add-four', 'add-five', 'add-six']);
  expect(joinUpdate(text, held)?.objects.map(o => o.id)).toEqual(['one', 'four', 'five', 'six']);
});

it('still sends only the changes after a restart on the same board', async () => {
  await save('one');
  const held = parseBoard(serializeBoard(board.store.read()));
  await board.stop();
  board = await startBoard(folder);
  await save('two');
  expect(changes(await (await poll(held)).text())).toEqual(['add-two']);
});

it('compresses the changes once for all the browsers holding the same one, and anew for another or a later board', async () => {
  const many = (count: number, from: string) => board.store.change({ id: `many-${from}`, commands: Array.from({ length: count }, (_, i) => ({ type: 'create' as const, object: object(`${from}-${i}`) })) });
  await many(3, 'a');
  const first = board.store.read();
  await many(3, 'b');
  const second = board.store.read();
  await many(3, 'c');
  vi.mocked(brotliCompress).mockClear();
  const ask = async (held: Board) => changes(await (await poll(held)).text());

  expect(await Promise.all([ask(first), ask(first), ask(first)])).toEqual([['many-b', 'many-c'], ['many-b', 'many-c'], ['many-b', 'many-c']]);
  expect(brotliCompress).toHaveBeenCalledTimes(1);
  expect(await ask(second)).toEqual(['many-c']);
  expect(brotliCompress).toHaveBeenCalledTimes(2);

  await many(3, 'd');
  expect(await ask(second)).toEqual(['many-c', 'many-d']);
  expect(brotliCompress).toHaveBeenCalledTimes(3);
});
