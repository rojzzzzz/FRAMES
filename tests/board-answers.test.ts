import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseBoard, serializeBoard } from '../src/domain/board';
import { historyMark } from '../src/domain/board-update';
import { readBoardAnswer } from '../src/client/board-answers';
import { Editor } from '../src/client/editor';
import { host as startBoard } from './board-host';
import { cleanup, must, object, project } from './helpers';

const browserFetch = globalThis.fetch;
let folder: string, board: Awaited<ReturnType<typeof startBoard>>, asked: string[], bodies: string[];
/** The browser's `fetch`, on the page the real host serves. */
beforeEach(async () => {
  folder = await project('Board answers '); board = await startBoard(folder);
  asked = []; bodies = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    asked.push(path);
    const response = await browserFetch(board.local + path, init);
    bodies.push(await response.clone().text());
    return response;
  });
});
afterEach(async () => { vi.unstubAllGlobals(); await board.stop(); await cleanup(folder); });

const add = (id: string) => board.store.change({ id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] });
const opened = () => parseBoard(serializeBoard(board.store.read()));
const sentChanges = (body: string | undefined) => (JSON.parse(must(body, 'an answer')) as { history: { id: string }[] }).history.length;

it('saves, undoes and redoes with answers holding only the new change, keeping the whole history', async () => {
  await add('one'); await add('two');
  const editor = new Editor(opened());
  try {
    editor.update('one', 'text', 'Changed'); await editor.save();
    expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
    await editor.reverse('undo');
    await editor.reverse('redo');

    expect(bodies.map(sentChanges)).toEqual([1, 1, 1]);
    expect(editor.getSnapshot().board).toEqual(board.store.read());
    expect(editor.getSnapshot().board.history).toHaveLength(5);
    expect(editor.canUndo).toBe(true);
  } finally { editor.dispose(); }
});

it('reads the whole board when the changes sent do not continue the ones it holds', async () => {
  await add('one');
  const held = opened();
  await add('two');
  const update = await browserFetch(`${board.local}/api/board?${new URLSearchParams({ history: historyMark(held) })}`);

  const other = { ...held, participants: { ...held.participants, gone: { id: 'gone', name: 'Gone', kind: 'human' as const } } };
  expect(await readBoardAnswer(update, other, AbortSignal.timeout(5000))).toEqual(board.store.read());
  expect(asked).toEqual(['/api/board']);
});

it('does not take another board, now at this address, for the one it holds', async () => {
  await add('one');
  const held = { ...opened(), id: 'another-board' };
  const update = await browserFetch(`${board.local}/api/board?${new URLSearchParams({ history: historyMark(held) })}`);
  await expect(readBoardAnswer(update, held, AbortSignal.timeout(5000))).rejects.toThrow('This address now serves a different board.');
});

it.each([
  { answered: 'before', theirs: 'two', shown: ['one', 'two'] },
  { answered: 'after', theirs: 'three', shown: ['one', 'two', 'three'] },
])('shows the right board when a save finishes while a poll answered $answered it is still arriving', async ({ answered, theirs, shown }) => {
  await add('one'); await add('two');
  const editor = new Editor(opened());
  try {
    const held = editor.confirmed;
    const poll = () => browserFetch(`${board.local}/api/board?${new URLSearchParams({ board: held.id, after: '0', history: historyMark(held) })}`);
    const early = await poll();
    editor.update('one', 'text', 'Mine'); await editor.save();
    if (theirs === 'three') await add('three');
    const answer = answered === 'before' ? early : await poll();

    expect(editor.receive(await readBoardAnswer(answer, held, AbortSignal.timeout(5000)))).toBe(true);
    const seen = editor.getSnapshot().board;
    expect(seen).toEqual(board.store.read());
    expect(seen.objects.map(o => o.id)).toEqual(shown);
    expect(seen.objects[0]?.content.text).toBe('Mine');
    expect(seen.history).toHaveLength(seen.revision);
  } finally { editor.dispose(); }
});
