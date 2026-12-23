import { describe, it, expect } from 'vitest';
import { applyRequest, clone, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { must, object } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const }, guest = { id: 'guest', name: 'Collaborator 1', kind: 'human' as const };

/** A board with two notes, each with a conversation, and the board discussion. */
function conversations(): Board {
  let board = createBoard('Project', host, '2026-12-01T10:00:00.000Z');
  board.participants['guest'] = clone(guest);
  board = applyRequest(board, { id: 'notes', commands: [
    { type: 'create', object: object('note1') }, { type: 'create', object: object('note2') },
  ] }, host.id, '2026-12-01T10:01:00.000Z');
  const discuss = (id: string, objectId: string | null): Command => ({ type: 'discuss', discussion: { id, objectId, message: { id: 'm-' + id, text: 'Hello ' + id, mentions: [] } } });
  return applyRequest(board, { id: 'talk', commands: [discuss('t1', 'note1'), discuss('t2', 'note2'), discuss('main', null)] }, host.id, '2026-12-01T10:02:00.000Z');
}
const send = (board: Board, id: string, actor = host.id, ...commands: Command[]) => applyRequest(board, { id, commands }, actor, '2026-12-01T10:05:00.000Z');
const create = (id: string, name: string): Command => ({ type: 'create-folder', folder: { id, name } });
const move = (discussionId: string, folderId: string | null): Command => ({ type: 'move-discussion', discussionId, folderId });
const folderOf = (board: Board, discussionId: string) => board.discussions.find(d => d.id === discussionId)?.folderId;

describe('folders for conversations', () => {
  it('creates a folder with its author and time, and any participant can then name it something else', () => {
    let board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    expect(board.folders).toEqual([{ id: 'work', name: 'Website', createdBy: 'host', createdAt: '2026-12-01T10:05:00.000Z' }]);
    board = send(board, 'f2', guest.id, { type: 'rename-folder', folderId: 'work', name: 'Launch' });
    expect(must(board.folders[0], 'folder').name).toBe('Launch');
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'folder', folderId: 'work', before: { exists: true, value: { name: 'Website' } }, after: { exists: true, value: { name: 'Launch' } } }] });
  });

  it('moves a conversation into a folder and back out without touching its messages', () => {
    let board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    const before = clone(board.discussions.find(d => d.id === 't1')!.messages);
    board = send(board, 'in', guest.id, move('t1', 'work'));
    expect(folderOf(board, 't1')).toBe('work');
    expect(folderOf(board, 't2')).toBeUndefined();
    expect(board.discussions.find(d => d.id === 't1')!.messages).toEqual(before);
    board = send(board, 'out', host.id, move('t1', null));
    expect(folderOf(board, 't1')).toBeUndefined();
    expect('folderId' in must(board.discussions.find(d => d.id === 't1'), 'discussion')).toBe(false);
    expect(board.discussions.find(d => d.id === 't1')!.messages).toEqual(before);
  });

  it('deletes a folder, leaves its conversations and their messages in the list, and never reuses its identity', () => {
    let board = send(conversations(), 'f1', host.id, create('work', 'Website'), move('t1', 'work'), move('t2', 'work'));
    const messages = clone(board.discussions.map(d => d.messages));
    board = send(board, 'gone', guest.id, { type: 'delete-folder', folderId: 'work' });
    expect(board.folders).toEqual([]);
    expect(board.discussions.map(d => d.messages)).toEqual(messages);
    expect(board.discussions.every(d => d.folderId === undefined)).toBe(true);
    expect(board.tombstones['work']).toBe(board.revision);
    expect(() => send(board, 'again', host.id, create('work', 'Back'))).toThrow('identity');
  });

  it('records each change in history as a folder or conversation effect', () => {
    let board = send(conversations(), 'f1', host.id, create('work', 'Website'), move('t1', 'work'));
    expect(board.history.at(-1)!.effects.map(e => e.target)).toEqual(['folder', 'discussion']);
    board = send(board, 'gone', host.id, { type: 'delete-folder', folderId: 'work' });
    expect(board.history.at(-1)!.effects).toMatchObject([
      { target: 'discussion', discussionId: 't1', before: { value: { folderId: 'work' } }, after: { exists: true } },
      { target: 'folder', folderId: 'work', before: { exists: true }, after: { exists: false } },
    ]);
  });

  it('survives saving and reloading', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'), move('t1', 'work'));
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });

  it('refuses names that are empty, padded, long, or across lines, and reused or oversized folder sets', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    const name = (value: string) => () => send(board, 'bad', host.id, create('other', value));
    for (const bad of ['', '   ', ' Padded', 'Padded ', 'Two\nlines', 'x'.repeat(61)]) expect(name(bad), JSON.stringify(bad)).toThrow('Name the folder in up to 60 characters on one line.');
    expect(() => send(board, 'bad', host.id, { type: 'rename-folder', folderId: 'work', name: '' })).toThrow('Name the folder');
    expect(() => send(board, 'bad', host.id, create('work', 'Again'))).toThrow('identity');
    expect(() => send(board, 'bad', host.id, create('t1', 'Clash'))).toThrow('identity');
    expect(() => send(board, 'bad', host.id, create('other', 'Website'))).not.toThrow();
    const many = Array.from({ length: 99 }, (_, i) => create('f' + i, 'Folder ' + i));
    const full = send(board, 'many', host.id, ...many);
    expect(() => send(full, 'one-more', host.id, create('last', 'Last'))).toThrow('up to 100 folders');
  });

  it('keeps the board conversation out of folders and refuses a folder or conversation that is not there', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    expect(() => send(board, 'bad', host.id, move('main', 'work'))).toThrow('The board discussion stays at the top.');
    expect(() => send(board, 'bad', host.id, move('t1', 'missing'))).toThrow('This folder is not on this board.');
    expect(() => send(board, 'bad', host.id, move('missing', 'work'))).toThrow('This discussion is not on this board.');
    expect(() => send(board, 'bad', host.id, { type: 'rename-folder', folderId: 'missing', name: 'x' })).toThrow('This folder is not on this board.');
    expect(() => send(board, 'bad', host.id, { type: 'delete-folder', folderId: 'missing' })).toThrow('This folder is not on this board.');
    expect(() => send(board, 'bad', host.id, move('t1', 'work'), move('t1', null))).toThrow('duplicate discussion operations');
  });

  it('answers a move into a folder someone else just deleted with a conflict, and leaves the conversation where it was', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    const afterDelete = send(board, 'gone', host.id, { type: 'delete-folder', folderId: 'work' });
    expect(() => send(afterDelete, 'late-move', guest.id, move('t1', 'work'))).toThrowError(expect.objectContaining({ status: 409 }));
    expect(folderOf(afterDelete, 't1')).toBeUndefined();
    expect(() => send(afterDelete, 'late-rename', guest.id, { type: 'rename-folder', folderId: 'work', name: 'Late' })).toThrowError(expect.objectContaining({ status: 409 }));
  });

  it('lets two people rename one folder in turn, keeping the last name saved', () => {
    let board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    board = send(board, 'a', host.id, { type: 'rename-folder', folderId: 'work', name: 'Mine' });
    board = send(board, 'b', guest.id, { type: 'rename-folder', folderId: 'work', name: 'Yours' });
    expect(must(board.folders[0], 'folder').name).toBe('Yours');
  });

  it('puts a conversation in a folder in the same change that starts it, and a new folder in the same change that fills it', () => {
    const board = createBoard('Project', host, '2026-12-01T10:00:00.000Z');
    const saved = applyRequest(board, { id: 'all', commands: [
      { type: 'create', object: object('note1') },
      create('work', 'Website'),
      { type: 'discuss', discussion: { id: 't1', objectId: 'note1', message: { id: 'm1', text: 'Hi', mentions: [] } } },
      move('t1', 'work'),
    ] }, host.id);
    expect(folderOf(saved, 't1')).toBe('work');
  });

  it('opens a board saved before folders existed, unchanged until someone makes one', () => {
    const legacy = JSON.parse(serializeBoard(conversations())); delete legacy.folders;
    const board = parseBoard(JSON.stringify(legacy));
    expect(board.folders).toEqual([]);
    expect(board.discussions.map(d => d.id)).toEqual(['t1', 't2', 'main']);
  });

  it('refuses a saved board whose conversation names a missing folder, or whose board discussion sits in one', () => {
    const saved = JSON.parse(serializeBoard(send(conversations(), 'f1', host.id, create('work', 'Website'), move('t1', 'work'))));
    const withEdit = (edit: (board: any) => void) => () => { const copy = clone(saved); edit(copy); return parseBoard(JSON.stringify(copy)); };
    expect(withEdit(b => { b.folders = []; })).toThrow('folder that is not on this board');
    expect(withEdit(b => { b.discussions.find((d: any) => d.id === 'main').folderId = 'work'; })).toThrow('Invalid or duplicate discussion.');
    expect(withEdit(b => { b.folders[0].name = ''; })).toThrow('Invalid or duplicate folder.');
    expect(withEdit(b => { b.folders.push(clone(b.folders[0])); })).toThrow('Invalid or duplicate folder.');
    expect(withEdit(b => { b.folders = 'x'; })).toThrow('invalid document structure');
    expect(withEdit(b => { b.history.at(-1).effects[0].folderId = 5; })).toThrow('Invalid structured history change.');
  });

  it('cannot be undone, like other discussion changes', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    expect(() => applyRequest(board, { id: 'undo', commands: [], revert: board.revision, expectedRevision: board.revision }, host.id)).toThrow('This action cannot be undone.');
  });

  it('files a question about a circled area like any other conversation', () => {
    const circle = { ...object('circle', 'stroke'), content: { text: '', points: [[0.1, 0.1], [0.9, 0.9]] } };
    let board = send(createBoard('Project', host), 'circle', host.id, { type: 'create', object: circle } as Command);
    board = send(board, 'ask', host.id, { type: 'discuss', discussion: { id: 'ask', objectId: 'circle', message: { id: 'ask-1', text: 'Which of these fit together?', mentions: [] } } });
    board = send(board, 'file', host.id, create('work', 'Website'), move('ask', 'work'));
    expect(folderOf(board, 'ask')).toBe('work');
    expect(board.discussions[0]!.messages.map(m => m.text)).toEqual(['Which of these fit together?']);
  });

  it('refuses to file a conversation deleted earlier in the same change, with a conflict and not a crash', () => {
    const board = send(conversations(), 'f1', host.id, create('work', 'Website'));
    expect(() => send(board, 'bad', host.id, { type: 'delete-discussion', discussionId: 't1' }, move('t1', 'work'))).toThrowError(expect.objectContaining({ status: 409, message: 'This discussion is not on this board.' }));
  });
});
