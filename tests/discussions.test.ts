import { describe, it, expect } from 'vitest';
import { applyRequest, clone, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { must, object  } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const }, guest = { id: 'guest', name: 'Collaborator 1', kind: 'human' as const };
function boardWithNote(): Board {
  const board = createBoard('Project', host, '2026-11-28T10:00:00.000Z');
  board.participants['guest'] = clone(guest);
  return applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, host.id, '2026-11-28T10:01:00.000Z');
}
const boardWithNote2 = (board: Board) => applyRequest(board, { id: 'create2', commands: [{ type: 'create', object: { ...object('note'), id: 'note2' } }] }, host.id);
const start = (board: Board, text = 'What does this mean?', mentions: string[] = []) =>
  applyRequest(board, { id: 'discuss', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text, mentions } } }] }, host.id, '2026-11-28T10:02:00.000Z');

describe('discussions on board objects', () => {
  it('attaches a discussion to its origin object and stamps every message with its author and time', () => {
    let board = start(boardWithNote(), 'Can @Collaborator 1 check this?', ['guest']);
    board = applyRequest(board, { id: 'reply', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'm2', text: 'Done, @Host', mentions: ['host'] } }] }, guest.id, '2026-11-28T10:03:00.000Z');
    expect(board.discussions).toEqual([{
      id: 'thread', origin: { objectId: 'note', incarnation: 1, type: 'note' }, createdBy: 'host', createdAt: '2026-11-28T10:02:00.000Z',
      messages: [
        { id: 'm1', text: 'Can @Collaborator 1 check this?', mentions: ['guest'], authorId: 'host', createdAt: '2026-11-28T10:02:00.000Z' },
        { id: 'm2', text: 'Done, @Host', mentions: ['host'], authorId: 'guest', createdAt: '2026-11-28T10:03:00.000Z' },
      ],
    }]);
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'message', discussionId: 'thread', messageId: 'm2', before: { exists: false } }] });
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });
  it('keeps the discussion and its origin identity when the origin is moved or removed', () => {
    let board = start(boardWithNote()), note = must(board.objects[0], 'board.objects[0]');
    board = applyRequest(board, { id: 'move', commands: [{ type: 'set', objectId: 'note', field: 'geometry', value: { x: 900 }, expected: note.versions.geometry, incarnation: note.incarnation }] }, host.id);
    note = must(board.objects[0], 'moved note');
    board = applyRequest(board, { id: 'remove', commands: [{ type: 'delete', objectId: 'note', expected: note.revision, incarnation: note.incarnation }] }, guest.id);
    expect(board.objects).toEqual([]);
    expect(must(board.discussions[0], 'board.discussions[0]').origin).toEqual({ objectId: 'note', incarnation: 1, type: 'note' });
    expect(must(board.discussions[0], 'board.discussions[0]').messages).toHaveLength(1);
    board = applyRequest(board, { id: 'after', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'm2', text: 'Still here', mentions: [] } }] }, guest.id);
    expect(must(parseBoard(serializeBoard(board)).discussions[0], 'parseBoard(serializeBoard(board)).discussions[0]').messages.map(m => m.text)).toEqual(['What does this mean?', 'Still here']);
  });
  it('rejects discussions without an origin, empty or oversized messages, unknown mentions and reused identities', () => {
    const board = start(boardWithNote());
    const discuss = (patch: Record<string, unknown>, message: Record<string, unknown> = {}) => () => applyRequest(board, { id: 'bad', commands: [{ type: 'discuss', discussion: { id: 'other', objectId: 'note', ...patch, message: { id: 'm9', text: 'Hi', mentions: [], ...message } } } as never] }, host.id);
    expect(discuss({ objectId: 'missing' })).toThrow('object on this board');
    expect(discuss({}, { text: '   ' })).toThrow('message');
    expect(discuss({}, { text: 'x'.repeat(10_001) })).toThrow('message');
    expect(discuss({}, { mentions: ['nobody'] })).toThrow('participant');
    expect(discuss({ id: 'thread' })).toThrow('identity');
    expect(discuss({}, { id: 'm1' })).toThrow('identity');
    expect(() => applyRequest(board, { id: 'bad', commands: [{ type: 'reply', discussionId: 'missing', message: { id: 'm9', text: 'Hi', mentions: [] } }] }, host.id)).toThrow('discussion');
  });
  it('opens boards saved before discussions existed', () => {
    const legacy = JSON.parse(serializeBoard(boardWithNote())); delete legacy.discussions;
    expect(parseBoard(JSON.stringify(legacy)).discussions).toEqual([]);
  });
});

it('merges two first posts from stale clients into the same board discussion', () => {
  const post = (id: string, text: string) => ({ id: 'save-' + id, commands: [{
    type: 'discuss' as const, discussion: { id: 'thread-' + id, objectId: null, message: { id, text, mentions: [] } },
  }] });
  let board = applyRequest(boardWithNote(), post('m1', 'Launch?'), host.id);
  board = applyRequest(board, post('m2', 'Ready'), guest.id);
  const note = must(board.objects[0], 'board.objects[0]');
  board = applyRequest(board, { id: 'remove', commands: [{ type: 'delete', objectId: 'note', expected: note.revision, incarnation: note.incarnation }] }, guest.id);
  expect(parseBoard(serializeBoard(board)).discussions).toMatchObject([{
    id: 'thread-m1', origin: { objectId: null },
    messages: [{ id: 'm1', authorId: host.id }, { id: 'm2', authorId: guest.id }],
  }]);
});

it('saves the specific message a reply answers and rejects an unknown target', () => {
  const board = start(boardWithNote());
  const reply = (replyTo: string) => applyRequest(board, { id: 'answer', commands: [{
    type: 'reply', discussionId: 'thread', message: { id: 'm2', text: 'Here is why', mentions: [], replyTo },
  }] }, guest.id);
  expect(must(parseBoard(serializeBoard(reply('m1'))).discussions[0], 'parseBoard(serializeBoard(reply(\'m1\'))).discussions[0]').messages[1]).toMatchObject({ replyTo: 'm1', authorId: guest.id });
  expect(() => reply('missing')).toThrow('message');
});

it('keeps independent reactions from stale collaborators and removes only the actor’s reaction', () => {
  const board = start(boardWithNote());
  const react = (current: Board, participantId: string, active: boolean, requestId: string, actor = participantId) =>
    applyRequest(current, { id: requestId, commands: [
      { type: 'react', messageId: 'm1', emoji: '👍', participantId, active },
    ] }, actor);
  const first = react(board, host.id, true, 'first');
  const both = react(first, guest.id, true, 'second');
  expect(must(must(both.discussions[0], 'both.discussions[0]').messages[0], 'nested array entry').reactions).toEqual([{ emoji: '👍', participantIds: ['host', 'guest'] }]);
  const removed = react(both, host.id, false, 'remove');
  expect(must(must(parseBoard(serializeBoard(removed)).discussions[0], 'parseBoard(serializeBoard(removed)).discussions[0]').messages[0], 'nested array entry').reactions)
    .toEqual([{ emoji: '👍', participantIds: ['guest'] }]);
  expect(() => react(removed, guest.id, false, 'spoof', host.id)).toThrow();
});

describe('archiving and deleting object discussions', () => {
  it('archives an object discussion and restores it, recording who did it and keeping its messages', () => {
    let board = start(boardWithNote());
    board = applyRequest(board, { id: 'archive', commands: [{ type: 'archive', discussionId: 'thread', archived: true }] }, guest.id, '2026-11-28T10:05:00.000Z');
    expect(board.discussions[0]).toMatchObject({ archived: { by: 'guest', at: '2026-11-28T10:05:00.000Z' }, messages: [{ id: 'm1' }] });
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'discussion', discussionId: 'thread', before: { exists: true }, after: { exists: true } }] });
    expect(parseBoard(serializeBoard(board))).toEqual(board);
    board = applyRequest(board, { id: 'restore', commands: [{ type: 'archive', discussionId: 'thread', archived: false }] }, host.id);
    expect(must(board.discussions[0], 'board.discussions[0]').archived).toBeUndefined();
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });
  it('deletes an object discussion for everyone, also after its object was removed, and never reuses its identities', () => {
    let board = start(boardWithNote()), note = must(board.objects[0], 'board.objects[0]');
    board = applyRequest(board, { id: 'remove', commands: [{ type: 'delete', objectId: 'note', expected: note.revision, incarnation: note.incarnation }] }, host.id);
    board = applyRequest(board, { id: 'forget', commands: [{ type: 'delete-discussion', discussionId: 'thread' }] }, guest.id);
    expect(board.discussions).toEqual([]);
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'discussion', discussionId: 'thread', before: { exists: true }, after: { exists: false } }] });
    expect(parseBoard(serializeBoard(board))).toEqual(board);
    const again = (discussionId: string, messageId: string) => () => applyRequest(boardWithNote2(board), { id: 'again', commands: [{ type: 'discuss', discussion: { id: discussionId, objectId: 'note2', message: { id: messageId, text: 'Hi', mentions: [] } } }] }, host.id);
    expect(again('thread', 'fresh')).toThrow('identity');
    expect(again('fresh', 'm1')).toThrow('identity');
  });
  it('keeps the board discussion: it cannot be archived or deleted', () => {
    const board = applyRequest(boardWithNote(), { id: 'chat', commands: [{ type: 'discuss', discussion: { id: 'chat', objectId: null, message: { id: 'c1', text: 'Hello', mentions: [] } } }] }, host.id);
    expect(() => applyRequest(board, { id: 'a', commands: [{ type: 'archive', discussionId: 'chat', archived: true }] }, host.id)).toThrow('board discussion');
    expect(() => applyRequest(board, { id: 'd', commands: [{ type: 'delete-discussion', discussionId: 'chat' }] }, host.id)).toThrow('board discussion');
    expect(() => applyRequest(board, { id: 'm', commands: [{ type: 'delete-discussion', discussionId: 'missing' }] }, host.id)).toThrow('discussion');
  });
});
