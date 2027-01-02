import { it, expect } from 'vitest';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BoardBytes } from '../src/server/board-bytes';
import { HostError } from '../src/server/host-log';
import { writeFileAtomic } from '../src/server/replace-file';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { serializeBoard, type Board, type Command } from '../src/domain/board';
import { create, diagram, save as saveTo } from './board-fixtures';
import { cleanup, must, object, project } from './helpers';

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

it('hands out one read-only board until the next change, and leaves earlier ones as they were', async () => {
  const folder = await project('Snapshots ');
  try {
    const store = await ProjectStore.open(folder);
    const first = store.peek();
    expect(store.peek()).toBe(first);
    expect(() => { (first as Board).title = 'Mine'; }).toThrow(TypeError);
    const copy = store.read(); copy.title = 'Mine';
    expect(store.peek().title).not.toBe('Mine');
    const made = await store.change({ id: 'a', commands: [{ type: 'create', object: object('a') }, { type: 'create', object: object('b') }] });
    expect(made.board).toBe(store.peek());
    expect(first.objects).toEqual([]);
    const before = store.peek();
    await store.changeAgent('agent', async board => {
      expect(board).toBe(before);
      return { result: undefined, profile: { name: 'Bot', kind: 'agent' }, request: { id: 'b', commands: [{ type: 'set', objectId: 'a', field: 'text', value: 'New', expected: 1, incarnation: 1 }] } };
    });
    const after = store.peek();
    expect(after.objects.map(o => o.content.text)).toEqual(['New', 'Original · 日本語']);
    expect(before.objects.map(o => o.content.text)).toEqual(['Original · 日本語', 'Original · 日本語']);
    expect(after.objects[1]).toBe(before.objects[1]);
    expect(() => { must(after.objects[0], 'a').content.text = 'Mine'; }).toThrow(TypeError);
    expect(() => { after.history.push(must(after.history[0], 'entry')); }).toThrow(TypeError);
    expect((await ProjectStore.open(folder)).peek()).toEqual(after);
  } finally { await cleanup(folder); }
});

it('writes the whole board after every kind of save, also after a refused, a failed and an undone one', async () => {
  const folder = await project('Whole file ');
  try {
    const file = join(folder, '.frames', 'board.json');
    // A board from elsewhere: history is not last, fields FRAMES does not know, and text that looks like the file itself.
    const tricky = '\n  "history": [],\u2028 "history": [] 🎉 日本語 \\';
    const saved = (await ProjectStore.open(folder)).read(), { history, id, ...rest } = saved;
    await writeFile(file, JSON.stringify({ id, history, future: { history: [] }, ...rest, title: 'Board' }));
    const text = async (store: ProjectStore) => {
      const now = await readFile(file, 'utf8');
      expect(now).toBe(serializeBoard(store.read()));
      expect(JSON.parse(now)).toEqual(store.read());
      return JSON.parse(now) as Board & { future: unknown };
    };
    for (let round = 0; round < 2; round++) {
      const store = await ProjectStore.open(folder), at = store.revision, save = (name: string, commands: Command[]) => store.change({ id: `${name}-${at}`, commands });
      await save('create', [{ type: 'create', object: { ...object(`note-${at}`), content: { text: tricky } } }]);
      expect((await text(store)).future).toEqual({ history: [] });
      await save('empty', [{ type: 'set-title', title: `Title ${at}`, expected: store.read().history.findLast(e => e.effects.some(f => f.target === 'title'))?.revision ?? 0 }]);
      await text(store);
      await expect(save('refused', [{ type: 'delete', objectId: 'nothing', expected: 1, incarnation: 1 }])).rejects.toThrow('This object changed');
      await store.change({ id: `undo-${at}`, commands: [], revert: store.revision, expectedRevision: store.revision });
      expect((await text(store)).title).toBe('Board');
      await save('talk', [{ type: 'discuss', discussion: { id: `talk-${at}`, objectId: `note-${at}`, message: { id: `hi-${at}`, text: tricky } } }]);
      expect((await text(store)).history).toHaveLength(at + 4);
    }
    const store = await ProjectStore.open(folder), create = (id: string) => store.change({ id, commands: [{ type: 'create', object: object(id) }] });
    await create('before');
    // A folder where the file goes makes the write itself fail, after the new entry was made ready.
    await rename(file, `${file}.aside`); await mkdir(file);
    await expect(create('lost')).rejects.toThrow('Could not save');
    await rmdir(file); await rename(`${file}.aside`, file);
    await text(store);
    await create('after');
    const now = await text(store);
    expect(now.objects.map(o => o.id).slice(-2)).toEqual(['before', 'after']);
  } finally { await cleanup(folder); }
});

it('writes the right board after an entry could not be turned into bytes', () => {
  const bytes = new BoardBytes(), text = (board: Board) => Buffer.concat(bytes.of(board)).toString('utf8');
  const board = saveTo(saveTo(diagram(), [create(object('d'))]), [create(object('e'))]);
  expect(text(board)).toBe(serializeBoard(board));
  // Every entry rewritten, as when a browser is merged into Host, and the last one fails.
  const [first, second, third] = board.history.map(entry => ({ ...entry, actorId: 'someone-with-a-longer-id' }));
  const broken = { ...must(third, 'third'), toJSON() { throw new Error('out of memory'); } };
  expect(() => bytes.of({ ...board, history: [must(first, 'first'), must(second, 'second'), broken] })).toThrow('out of memory');
  const next = saveTo(board, [create(object('f'))]);
  expect(text(next)).toBe(serializeBoard(next));
});

it('opens a board saved with whole order lists, leaves its file alone until a save, then writes and undoes it in the short form', async () => {
  const folder = await project('Older board ');
  try {
    const older = JSON.parse(await readFile(join(__dirname, 'fixtures', 'whole-order-lists.json'), 'utf8')) as { orders: string[][]; board: Board };
    const file = join(folder, '.frames', 'board.json'), before = JSON.stringify(older.board, null, 2) + '\n';
    await mkdir(join(folder, '.frames')); await writeFile(file, before);
    const store = await ProjectStore.open(folder);
    expect(await readFile(file, 'utf8')).toBe(before);

    await store.change({ id: 'undo-7', commands: [], revert: 7, expectedRevision: 7 });
    const saved = await readFile(file, 'utf8');
    expect(saved).toBe(serializeBoard(store.read()));
    expect(saved).toMatch(/^\{\n {2}"format": "frames-board",\n {2}"version": 2,/);
    expect(saved).not.toContain('"target": "order"');
    expect(saved).toContain('"target": "order-change"');
    const again = await ProjectStore.open(folder);
    expect(again.read()).toEqual(store.read());
    expect(again.read().order).toEqual(older.orders[5]);
  } finally { await cleanup(folder); }
});

it('looks for the shared data of removed cards only after a save that removes or replaces a card', async () => {
  const folder = await project('Card cleanup ');
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'two', commands: [{ type: 'create', object: object('keep') }, { type: 'create', object: object('gone') }] });
    const cleanups: string[][] = [];
    const keepOnly = store.shared.keepOnly.bind(store.shared);
    store.shared.keepOnly = cards => { cleanups.push(cards.map(card => card.objectId)); return keepOnly(cards); };
    const note = must(store.read().objects.find(o => o.id === 'keep'), 'keep');
    await store.change({ id: 'move', commands: [{ type: 'set', objectId: 'keep', field: 'geometry', value: { ...note.geometry, x: 9 }, expected: note.versions.geometry, incarnation: note.incarnation }] });
    await store.change({ id: 'add', commands: [{ type: 'create', object: object('new') }] });
    expect(cleanups).toEqual([]);
    const gone = must(store.read().objects.find(o => o.id === 'gone'), 'gone');
    await store.change({ id: 'remove', commands: [{ type: 'delete', objectId: 'gone', expected: gone.revision, incarnation: gone.incarnation }] });
    expect(cleanups).toEqual([['keep', 'new']]);
  } finally { await cleanup(folder); }
});

it('forgets the shared data of a card whose creation is undone', async () => {
  const folder = await project('Undo card ');
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'make', commands: [{ type: 'create', object: object('card') }] });
    const cleanups: string[][] = [];
    const keepOnly = store.shared.keepOnly.bind(store.shared);
    store.shared.keepOnly = cards => { cleanups.push(cards.map(card => card.objectId)); return keepOnly(cards); };
    await store.change({ id: 'undo-make', commands: [], revert: store.read().revision, expectedRevision: store.read().revision });
    expect(store.read().objects).toEqual([]);
    expect(cleanups).toEqual([[]]);
  } finally { await cleanup(folder); }
});

it('tries a failed cleanup of removed cards again on the next save', async () => {
  const folder = await project('Cleanup retry ');
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'two', commands: [{ type: 'create', object: object('keep') }, { type: 'create', object: object('gone') }] });
    const cleanups: string[][] = [];
    const keepOnly = store.shared.keepOnly.bind(store.shared);
    let fail = true;
    store.shared.keepOnly = cards => { cleanups.push(cards.map(card => card.objectId)); if (fail) { fail = false; return Promise.reject(new Error('locked')); } return keepOnly(cards); };
    const gone = must(store.read().objects.find(o => o.id === 'gone'), 'gone');
    await store.change({ id: 'remove', commands: [{ type: 'delete', objectId: 'gone', expected: gone.revision, incarnation: gone.incarnation }] });
    const note = must(store.read().objects.find(o => o.id === 'keep'), 'keep');
    const move = (id: string, x: number) => store.change({ id, commands: [{ type: 'set', objectId: 'keep', field: 'geometry', value: { ...note.geometry, x }, expected: must(store.read().objects.find(o => o.id === 'keep'), 'keep').versions.geometry, incarnation: note.incarnation }] });
    await move('move-1', 1);
    await move('move-2', 2);
    expect(cleanups).toEqual([['keep'], ['keep']]);
  } finally { await cleanup(folder); }
});
