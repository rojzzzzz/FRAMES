import { it, expect } from 'vitest';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HostError } from '../src/server/host-log';
import { writeFileAtomic } from '../src/server/replace-file';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { cleanup, object, project } from './helpers';

it('acknowledges changes only after durable replacement, and retains the old state on write failure', async () => {
  const folder = await project('Store '); let fail = false;
  try {
    const store = await ProjectStore.open(folder, async (file, board) => { if (fail) throw new Error('disk failure'); await writeAtomic(file, board); });
    const initial = store.read(), request = { id: 'create-note', commands: [{ type: 'create' as const, object: object('note') }] };
    fail = true; await expect(store.change(request)).rejects.toThrow('Could not save');
    expect(store.read()).toEqual(initial); expect(JSON.parse(await readFile(store.file, 'utf8'))).toEqual(initial);
    fail = false; const confirmed = await store.change(request);
    expect(JSON.parse(await readFile(store.file, 'utf8'))).toEqual(confirmed.board);
    expect((await ProjectStore.open(folder)).read()).toEqual(confirmed.board);
    expect((await store.change(request)).board).toEqual(confirmed.board);
  } finally { await cleanup(folder); }
});
it('serializes saves so overlapping requests cannot lose unrelated objects', async () => {
  const folder = await project('Concurrent store ');
  try {
    const store = await ProjectStore.open(folder);
    await Promise.all([store.change({ id: 'a', commands: [{ type: 'create', object: object('a') }] }), store.change({ id: 'b', commands: [{ type: 'create', object: object('b') }] })]);
    expect(store.read().order).toEqual(['a', 'b']); expect(store.read().history).toHaveLength(2);
    expect((await ProjectStore.open(folder)).read()).toEqual(store.read());
  } finally { await cleanup(folder); }
});
it('leaves an incompatible/corrupt saved file intact instead of replacing it with an empty board', async () => {
  const folder = await project('Corrupt board ');
  try {
    await ProjectStore.open(folder); const file = join(folder, '.frames', 'board.json'), source = '{"format":"frames-board","version":999}';
    await writeFile(file, source); await expect(ProjectStore.open(folder)).rejects.toThrow('compatible FRAMES');
    expect(await readFile(file, 'utf8')).toBe(source);
  } finally { await cleanup(folder); }
});
it.skipIf(process.platform !== 'win32')('saves while another program briefly holds the board file open', async () => {
  const folder = await project('Held board ');
  try {
    const store = await ProjectStore.open(folder);
    const { UV_FS_O_EXLOCK } = constants as typeof constants & { UV_FS_O_EXLOCK: number };
    const handle = await open(store.file, constants.O_RDONLY | UV_FS_O_EXLOCK);
    const released = delay(800).finally(() => handle.close());
    const saved = await store.change({ id: 'held', commands: [{ type: 'create', object: object('held') }] });
    await released;
    expect(JSON.parse(await readFile(store.file, 'utf8'))).toEqual(saved.board);
  } finally { await cleanup(folder); }
});

it.skipIf(process.platform !== 'win32')('names a file another program keeps open without saying where it is', async () => {
  const folder = await project('Private folder ');
  const file = join(folder, 'held.json');
  await writeFile(file, '{}');
  const { UV_FS_O_EXLOCK } = constants as typeof constants & { UV_FS_O_EXLOCK: number };
  const handle = await open(file, constants.O_RDONLY | UV_FS_O_EXLOCK);
  try {
    const failure = await writeFileAtomic(file, '[]').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HostError);
    expect((failure as Error).message).toBe('Could not update held.json because another program kept it open.');
  } finally { await handle.close(); await cleanup(folder); }
});

it('reports created messages only after saving, and reports none for a replay', async () => {
  const folder = await project('Messages ');
  try {
    const store = await ProjectStore.open(folder);
    const request = { id: 'ask', commands: [{ type: 'discuss' as const, discussion: {
      id: 'thread', objectId: null, message: { id: 'question', text: 'Hello', mentions: [] },
    } }] };
    const saved = await store.change(request);
    expect(saved.createdMessages).toMatchObject([{ discussionId: 'thread', message: { id: 'question', authorId: store.ownerId } }]);
    expect((await store.change(request)).createdMessages).toEqual([]);
    expect(JSON.parse(await readFile(store.file, 'utf8'))).toEqual(saved.board);
  } finally { await cleanup(folder); }
});
