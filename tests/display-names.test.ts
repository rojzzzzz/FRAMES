import { describe, it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { messageParts } from '../src/client/discussion';
import { must, cleanup, object, project  } from './helpers';
import { ProjectStore } from '../src/server/store';
import { applyRequest, clone, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';

const host = { id: 'host', name: 'Host', kind: 'human' as const };
function initial(): Board {
  const board = createBoard('Project', host, '2026-11-28T10:00:00.000Z');
  board.participants['guest'] = { id: 'guest', name: 'Collaborator 1', kind: 'human' };
  return board;
}
const rename = (board: Board, participantId: string, name: string, actorId = participantId) =>
  applyRequest(board, { id: crypto.randomUUID(), commands: [{ type: 'rename', participantId, name }] }, actorId, '2026-11-28T10:05:00.000Z');

describe('display names', () => {
  it('lets a participant change their own name and records the old one in history', () => {
    const board = rename(initial(), 'guest', 'Ana');
    expect(board.participants['guest']).toEqual({ id: 'guest', name: 'Ana', kind: 'human' });
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'participant', participantId: 'guest', before: { exists: true, value: 'Collaborator 1' }, after: { exists: true, value: 'Ana' } }] });
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });
  it('rejects renaming someone else, blank, untrimmed, too long, @ or duplicate names', () => {
    const board = initial();
    expect(() => rename(board, 'host', 'Boss', 'guest')).toThrow('your own name');
    for (const name of ['', '   ', ' Ana', 'A'.repeat(41), 'Ana@home', 'Line\nbreak', 'host', 'HOST']) expect(() => rename(board, 'guest', name), name).toThrow();
    expect(rename(board, 'guest', 'Collaborator 1').revision).toBe(board.revision + 1);
  });
  it('keeps existing boards without renames readable', () => {
    const board = clone(initial());
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });
});

describe('renaming in the editor', () => {
  it('shows the new name at once and saves it through the normal save', async () => {
    let authority = initial();
    const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
    try {
      editor.rename('guest', 'Ana');
      expect(must(editor.getSnapshot().board.participants['guest'], 'editor.getSnapshot().board.participants.guest').name).toBe('Ana');
      expect(editor.getSnapshot().status).toBe('unsaved');
      await editor.save();
      expect(editor.getSnapshot().status).toBe('saved');
      expect(must(authority.participants['guest'], 'authority.participants.guest').name).toBe('Ana');
    } finally { editor.dispose(); }
  });
  it('names someone who has not saved anything yet', async () => {
    let authority = initial();
    const editor = new Editor(authority, async request => {
      authority = applyRequest({ ...authority, participants: { ...authority.participants, newcomer: { id: 'newcomer', name: 'Collaborator 2', kind: 'human' } } }, request, 'newcomer');
      return clone(authority);
    });
    try {
      editor.rename('newcomer', 'Bea');
      expect(must(editor.getSnapshot().board.participants['newcomer'], 'editor.getSnapshot().board.participants.newcomer').name).toBe('Bea');
      await editor.save();
      expect(must(authority.participants['newcomer'], 'authority.participants.newcomer').name).toBe('Bea');
    } finally { editor.dispose(); }
  });
  it('drops a draft name someone else saved first, so other edits still save', async () => {
    let authority = initial();
    const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
    try {
      editor.rename('guest', 'Ana');
      authority = rename(authority, 'host', 'ana');
      expect(editor.receive(clone(authority))).toBe(true);
      expect(must(editor.getSnapshot().board.participants['guest'], 'editor.getSnapshot().board.participants.guest').name).toBe('Collaborator 1');
      expect(editor.hasUnsaved()).toBe(false);
    } finally { editor.dispose(); }
  });
  it('keeps a draft name over another participant\'s later changes', async () => {
    let authority = initial();
    const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
    try {
      editor.rename('guest', 'Ana');
      authority = rename(authority, 'host', 'Owner');
      expect(editor.receive(clone(authority))).toBe(true);
      expect(editor.getSnapshot().board.participants).toMatchObject({ host: { name: 'Owner' }, guest: { name: 'Ana' } });
    } finally { editor.dispose(); }
  });
});

describe('mentions after a rename', () => {
  it('shows every mention of a renamed person, by old or new name, with the new name', () => {
    let board = applyRequest(initial(), { id: 'note', commands: [{ type: 'create', object: object('note') }] }, host.id, '2026-11-28T10:01:00.000Z');
    board = applyRequest(board, { id: 'discuss', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text: 'Can @Collaborator 1 check?', mentions: ['guest'] } } }] }, host.id, '2026-11-28T10:02:00.000Z');
    board = rename(board, 'guest', 'Ana');
    board = applyRequest(board, { id: 'reply', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'm2', text: '@Ana or @Collaborator 1?', mentions: ['guest'] } }] }, host.id, '2026-11-28T10:06:00.000Z');
    const [first, second] = must(board.discussions[0], 'board.discussions[0]').messages;
    expect(messageParts(must(first, 'first'), board)).toEqual([{ text: 'Can ' }, { text: '@Ana', mention: 'guest' }, { text: ' check?' }]);
    expect(messageParts(must(second, 'second'), board)).toEqual([{ text: '@Ana', mention: 'guest' }, { text: ' or ' }, { text: '@Ana', mention: 'guest' }, { text: '?' }]);
  });
  it('resolves a mention typed before the person renamed, even when it was saved after', () => {
    let board = applyRequest(initial(), { id: 'note', commands: [{ type: 'create', object: object('note') }] }, host.id, '2026-11-28T10:01:00.000Z');
    board = rename(board, 'guest', 'Ana');
    board = applyRequest(board, { id: 'discuss', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text: 'Hi @Collaborator 1', mentions: ['guest'] } } }] }, host.id, '2026-11-28T10:09:00.000Z');
    expect(messageParts(must(must(board.discussions[0], 'board.discussions[0]').messages[0], 'nested array entry'), board)).toEqual([{ text: 'Hi ' }, { text: '@Ana', mention: 'guest' }]);
  });
});

describe('generated names', () => {
  it('never hands a newcomer a name someone chose in another letter case', async () => {
    const folder = await project('Names ');
    try {
      const store = await ProjectStore.open(folder);
      const create = (id: string) => ({ id: crypto.randomUUID(), commands: [{ type: 'create' as const, object: object(id) }] });
      await store.change(create('a'), 'first');
      await store.change({ id: crypto.randomUUID(), commands: [{ type: 'rename', participantId: 'first', name: 'collaborator 2' }] }, 'first');
      const { board } = await store.change(create('b'), 'second');
      expect(must(board.participants['second'], 'board.participants.second').name.toLowerCase()).not.toBe('collaborator 2');
    } finally { await cleanup(folder); }
  });
});
