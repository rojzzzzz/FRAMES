import { it, expect } from 'vitest';
import { applyRequest, createBoard, type Board, type Command } from '../src/domain/board';
import { discussionIndex } from '../src/client/discussion';
import { object } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const };
const talk = (id: string, objectId: string | null): Command => ({ type: 'discuss', discussion: { id, objectId, message: { id: 'm-' + id, text: 'Hello ' + id, mentions: [] } } });
const send = (board: Board, id: string, ...commands: Command[]) => applyRequest(board, { id, commands }, host.id);
function room(): Board {
  const notes = ['a', 'b', 'c', 'd'].map((id): Command => ({ type: 'create', object: object(id) }));
  const board = send(createBoard('Project', host), 'notes', ...notes);
  return send(board, 'talk', talk('main', null), ...['a', 'b', 'c', 'd'].map(id => talk('t-' + id, id)));
}

it('lists loose conversations in the order they began and none in a folder when there are no folders', () => {
  expect(discussionIndex(room())).toEqual({ folders: [], loose: ['a', 'b', 'c', 'd'], archived: [] });
});

it('groups each folder\'s conversations under it, folders in the order they were made, and leaves the rest loose', () => {
  const board = send(room(), 'f', { type: 'create-folder', folder: { id: 'f1', name: 'One' } }, { type: 'create-folder', folder: { id: 'f2', name: 'Two' } },
    { type: 'move-discussion', discussionId: 't-c', folderId: 'f1' }, { type: 'move-discussion', discussionId: 't-a', folderId: 'f1' }, { type: 'move-discussion', discussionId: 't-d', folderId: 'f2' });
  expect(discussionIndex(board)).toMatchObject({ folders: [{ folder: { id: 'f1', name: 'One' }, conversations: ['a', 'c'] }, { folder: { id: 'f2' }, conversations: ['d'] }], loose: ['b'], archived: [] });
});

it('keeps an empty folder, and sends a conversation back to the list when its folder is deleted', () => {
  let board = send(room(), 'f', { type: 'create-folder', folder: { id: 'f1', name: 'One' } }, { type: 'move-discussion', discussionId: 't-a', folderId: 'f1' });
  board = send(board, 'out', { type: 'move-discussion', discussionId: 't-a', folderId: null });
  expect(discussionIndex(board).folders).toEqual([{ folder: expect.objectContaining({ id: 'f1' }), conversations: [] }]);
  board = send(board, 'in', { type: 'move-discussion', discussionId: 't-a', folderId: 'f1' });
  board = send(board, 'gone', { type: 'delete-folder', folderId: 'f1' });
  expect(discussionIndex(board)).toEqual({ folders: [], loose: ['a', 'b', 'c', 'd'], archived: [] });
});

it('files an archived conversation or one about a removed object under Archived, and brings an archived one back to its folder when restored', () => {
  let board = send(room(), 'f', { type: 'create-folder', folder: { id: 'f1', name: 'One' } }, { type: 'move-discussion', discussionId: 't-a', folderId: 'f1' }, { type: 'move-discussion', discussionId: 't-b', folderId: 'f1' });
  board = send(board, 'archive', { type: 'archive', discussionId: 't-a', archived: true });
  const b = board.objects.find(o => o.id === 'b')!;
  board = send(board, 'remove', { type: 'delete', objectId: 'b', expected: b.revision, incarnation: b.incarnation });
  expect(discussionIndex(board)).toMatchObject({ folders: [{ conversations: [] }], loose: ['c', 'd'], archived: ['a', 'b'] });
  board = send(board, 'restore', { type: 'archive', discussionId: 't-a', archived: false });
  expect(discussionIndex(board)).toMatchObject({ folders: [{ conversations: ['a'] }], loose: ['c', 'd'], archived: ['b'] });
});
