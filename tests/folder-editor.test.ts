import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, diff, overlay, type Board, type Command } from '../src/domain/board';
import { must, object } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const };
/** Two notes with a conversation each, and the board conversation. */
function initial(): Board {
  let board = createBoard('Project', host);
  board.participants['guest'] = { id: 'guest', name: 'Collaborator 1', kind: 'human' };
  board = applyRequest(board, { id: 'initial', commands: [{ type: 'create', object: object('note1') }, { type: 'create', object: object('note2') }] }, host.id);
  const talk = (id: string, objectId: string | null): Command => ({ type: 'discuss', discussion: { id, objectId, message: { id: 'm-' + id, text: 'Hello ' + id, mentions: [] } } });
  return applyRequest(board, { id: 'talk', commands: [talk('t1', 'note1'), talk('t2', 'note2'), talk('main', null)] }, host.id);
}
function open(authority: { board: Board }, as = 'guest') {
  return new Editor(authority.board, async request => { authority.board = applyRequest(authority.board, request, as); return clone(authority.board); });
}
const folderOf = (board: Board, discussionId: string) => board.discussions.find(d => d.id === discussionId)?.folderId;

it('shows a new folder and a move at once, and saves them in order through the normal save', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    const id = editor.createFolder();
    expect(editor.getSnapshot().board.folders).toMatchObject([{ id, name: 'New folder' }]);
    editor.moveToFolder('note1', id);
    expect(folderOf(editor.getSnapshot().board, 't1')).toBe(id);
    expect(editor.getSnapshot().status).toBe('unsaved');
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(authority.board.folders).toMatchObject([{ id, name: 'New folder', createdBy: 'guest' }]);
    expect(folderOf(authority.board, 't1')).toBe(id);
    expect(folderOf(authority.board, 't2')).toBeUndefined();
  } finally { editor.dispose(); }
});

it('names a folder when it is made, renames it, takes a conversation out, and deletes it keeping the conversations', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    const id = editor.createFolder('Website');
    editor.moveToFolder('note1', id); editor.moveToFolder('note2', id);
    await editor.save();
    editor.renameFolder(id, 'Launch');
    editor.moveToFolder('note2', null);
    await editor.save();
    expect(authority.board.folders).toMatchObject([{ name: 'Launch' }]);
    expect(folderOf(authority.board, 't1')).toBe(id);
    expect(folderOf(authority.board, 't2')).toBeUndefined();
    editor.deleteFolder(id);
    expect(folderOf(editor.getSnapshot().board, 't1')).toBeUndefined();
    await editor.save();
    expect(authority.board.folders).toEqual([]);
    expect(authority.board.discussions.map(d => d.messages.map(m => m.text))).toEqual([['Hello t1'], ['Hello t2'], ['Hello main']]);
  } finally { editor.dispose(); }
});

it('moves a conversation that was only just started, in the save that starts it', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    editor.remove('note2');
    const note = must(editor.getSnapshot().board.objects[0], 'note');
    editor.discuss(note.id, 'First words');
    const fresh = must(editor.getSnapshot().board.discussions.find(d => d.messages.some(m => m.text === 'First words')), 'new conversation');
    const folder = editor.createFolder('Inbox');
    editor.moveToFolder(note.id, folder);
    expect(folderOf(editor.getSnapshot().board, fresh.id)).toBe(folder);
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(authority.board.discussions.filter(d => d.folderId === folder).map(d => d.messages.map(m => m.text))).toEqual([['Hello t1'], ['First words']]);
  } finally { editor.dispose(); }
});

it('leaves the board conversation at the top and does nothing for a move that changes nothing', () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    const id = editor.createFolder('Website');
    editor.moveToFolder(null, id);
    editor.moveToFolder('note1', null);
    expect(editor.getSnapshot().board.discussions.every(d => d.folderId === undefined)).toBe(true);
    expect(diff(authority.board, editor.getSnapshot().board).map(c => c.type)).toEqual(['create-folder']);
  } finally { editor.dispose(); }
});

it('shows another person\'s folders and moves without losing a draft move of its own', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    const mine = editor.createFolder('Mine');
    editor.moveToFolder('note1', mine);
    authority.board = applyRequest(authority.board, { id: 'theirs', commands: [{ type: 'create-folder', folder: { id: 'theirs', name: 'Theirs' } }, { type: 'move-discussion', discussionId: 't2', folderId: 'theirs' }] }, host.id);
    expect(editor.receive(clone(authority.board))).toBe(true);
    const board = editor.getSnapshot().board;
    expect(board.folders.map(f => f.name)).toEqual(['Theirs', 'Mine']);
    expect(folderOf(board, 't1')).toBe(mine);
    expect(folderOf(board, 't2')).toBe('theirs');
    await editor.save();
    expect(authority.board.folders.map(f => f.name)).toEqual(['Theirs', 'Mine']);
  } finally { editor.dispose(); }
});

it('lets go of a move or a rename into a folder someone else deleted first, with nothing to save and no error', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    authority.board = applyRequest(authority.board, { id: 'make', commands: [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }] }, host.id);
    expect(editor.receive(clone(authority.board))).toBe(true);
    editor.moveToFolder('note1', 'work');
    editor.renameFolder('work', 'Launch');
    const revision = authority.board.revision;
    authority.board = applyRequest(authority.board, { id: 'gone', commands: [{ type: 'delete-folder', folderId: 'work' }] }, host.id);
    expect(editor.receive(clone(authority.board))).toBe(true);
    expect(editor.getSnapshot().board.folders).toEqual([]);
    expect(folderOf(editor.getSnapshot().board, 't1')).toBeUndefined();
    expect(editor.hasUnsaved()).toBe(false);
    await editor.save();
    expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
    expect(authority.board.revision).toBe(revision + 1);
    expect(authority.board.discussions.find(d => d.id === 't1')).not.toHaveProperty('folderId');
  } finally { editor.dispose(); }
});

it('keeps the last folder name saved when two people rename at once, and each draft shows its own until saved', async () => {
  const authority = { board: initial() }, editor = open(authority);
  try {
    authority.board = applyRequest(authority.board, { id: 'make', commands: [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }] }, host.id);
    editor.receive(clone(authority.board));
    editor.renameFolder('work', 'Mine');
    authority.board = applyRequest(authority.board, { id: 'theirs', commands: [{ type: 'rename-folder', folderId: 'work', name: 'Theirs' }] }, host.id);
    expect(editor.receive(clone(authority.board))).toBe(true);
    expect(must(editor.getSnapshot().board.folders[0], 'folder').name).toBe('Mine');
    await editor.save();
    expect(must(authority.board.folders[0], 'folder').name).toBe('Mine');
  } finally { editor.dispose(); }
});

it('turns a folder deleted in a draft into one delete, not a move for each of its conversations', () => {
  let base = initial();
  base = applyRequest(base, { id: 'f', commands: [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }, { type: 'move-discussion', discussionId: 't1', folderId: 'work' }, { type: 'move-discussion', discussionId: 't2', folderId: 'work' }] }, host.id);
  const deleteFolder: Command = { type: 'delete-folder', folderId: 'work' };
  expect(diff(base, overlay(base, [deleteFolder]))).toEqual([deleteFolder]);
  const rename: Command = { type: 'rename-folder', folderId: 'work', name: 'Launch' };
  const out: Command = { type: 'move-discussion', discussionId: 't1', folderId: null };
  expect(diff(base, overlay(base, [rename, out]))).toEqual([rename, out]);
});
