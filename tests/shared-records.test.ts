import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import { applyRequest, BoardError, diff, freezeBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { create, diagram, room, save } from './board-fixtures';
import { RUNS, actor, applyEdits, edits, hitsKnownGap, malformedRequest, savedBoard } from './board-properties';
import { must, object } from './helpers';

vi.setConfig({ testTimeout: Math.max(20_000, RUNS * 40) });

/** A discussion with two messages in a folder, beside a second discussion nothing below touches. */
function talk(): Board {
  let board = save(diagram(), [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'a', message: { id: 'first', text: 'First' } } },
    { type: 'discuss', discussion: { id: 'other', objectId: 'b', message: { id: 'elsewhere', text: 'Elsewhere' } } },
    { type: 'create-folder', folder: { id: 'folder', name: 'Plans' } },
  ]);
  board = save(board, [
    { type: 'reply', discussionId: 'thread', message: { id: 'second', text: 'Second' } },
    { type: 'react', messageId: 'first', emoji: '👍', participantId: 'host', active: true },
    { type: 'move-discussion', discussionId: 'thread', folderId: 'folder' },
  ]);
  return board;
}
const thread = (board: Board) => must(board.discussions.find(d => d.id === 'thread'), 'thread');

describe('a change copies only the records it touches', () => {
  it('keeps every other object, connector, discussion and history entry as the same record', () => {
    const before = talk();
    const after = save(before, [{ type: 'set', objectId: 'b', field: 'text', value: 'New', expected: 1, incarnation: 1 }]);
    expect(after.objects[0]).toBe(before.objects[0]);
    expect(after.objects[1]).not.toBe(before.objects[1]);
    expect(after.objects[1]!.content.text).toBe('New');
    expect(before.objects[1]!.content.text).toBe('Original · 日本語');
    expect(after.connections[0]).toBe(before.connections[0]);
    expect(after.discussions[0]).toBe(before.discussions[0]);
    expect(before.history).toHaveLength(3);
    expect(after.history).toHaveLength(4);
    expect(after.history.slice(0, 3).every((entry, i) => entry === before.history[i])).toBe(true);
  });

  const changes: Record<string, Command[]> = {
    'a reply': [{ type: 'reply', discussionId: 'thread', message: { id: 'third', text: 'Third' } }],
    'two replies': [{ type: 'reply', discussionId: 'thread', message: { id: 'third', text: 'Third' } }, { type: 'reply', discussionId: 'thread', message: { id: 'fourth', text: 'Fourth', replyTo: 'third' } }],
    'a reaction added': [{ type: 'react', messageId: 'second', emoji: '🎉', participantId: 'host', active: true }],
    'a second emoji on a message': [{ type: 'react', messageId: 'first', emoji: '🎉', participantId: 'host', active: true }],
    'a reaction removed': [{ type: 'react', messageId: 'first', emoji: '👍', participantId: 'host', active: false }],
    'a reply and a reaction to it': [{ type: 'reply', discussionId: 'thread', message: { id: 'third', text: 'Third' } }, { type: 'react', messageId: 'third', emoji: '🎉', participantId: 'host', active: true }],
    'an archive': [{ type: 'archive', discussionId: 'thread', archived: true }],
    'a discussion leaving its folder': [{ type: 'move-discussion', discussionId: 'thread', folderId: null }],
    'a deleted folder': [{ type: 'delete-folder', folderId: 'folder' }],
    'a renamed folder': [{ type: 'rename-folder', folderId: 'folder', name: 'Later' }],
    'a new folder renamed and filled': [{ type: 'create-folder', folder: { id: 'new', name: 'New' } }, { type: 'rename-folder', folderId: 'new', name: 'Newer' }, { type: 'move-discussion', discussionId: 'thread', folderId: 'new' }],
    'a deleted discussion': [{ type: 'delete-discussion', discussionId: 'thread' }],
    'a removed object': [{ type: 'disconnect', connectionId: 'bc', expected: 1, incarnation: 1 }, { type: 'delete', objectId: 'c', expected: 1, incarnation: 1 }],
    'a renamed person': [{ type: 'rename', participantId: 'host', name: 'Ada' }],
    'an icon': [{ type: 'icon', participantId: 'host', icon: 'faces/shy' }],
  };
  for (const [name, commands] of Object.entries(changes)) it(`leaves a frozen board as it was: ${name}`, () => {
    const before = freezeBoard(talk()), text = serializeBoard(before);
    const after = save(before, commands);
    expect(serializeBoard(before)).toBe(text);
    expect(serializeBoard(after)).not.toBe(text);
    expect(serializeBoard(parseBoard(serializeBoard(after)))).toBe(serializeBoard(after));
    expect(after.discussions.find(d => d.id === 'other')).toBe(before.discussions[1]);
  });

  it('does not keep hold of the values a request sent', () => {
    const value = { x: 5, y: 6, width: 100, height: 100, rotation: 0 }, item = object('new');
    const after = save(diagram(), [{ type: 'set', objectId: 'b', field: 'geometry', value, expected: 1, incarnation: 1 }, create(item)]);
    value.x = 999; item.content.text = 'Changed later';
    expect(must(after.objects.find(o => o.id === 'b'), 'b').geometry.x).toBe(5);
    expect(must(after.objects.find(o => o.id === 'new'), 'new').content.text).toBe('Original · 日本語');
    expect(JSON.stringify(after.history.at(-1))).not.toContain('Changed later');
  });

  it('gives several new objects in one change their own numbers', () => {
    const after = save(diagram(), [{ type: 'delete', objectId: 'c', expected: 1, incarnation: 1 }, { type: 'disconnect', connectionId: 'bc', expected: 1, incarnation: 1 }, create(object('d')), create(object('e')), create(object('f'))]);
    expect(after.objects.map(o => [o.id, o.nameNumber])).toEqual([['a', 1], ['b', 2], ['d', 4], ['e', 5], ['f', 6]]);
  });

  it('never writes to the board a change starts from, and saves a board that reads back the same', () => {
    fc.assert(fc.property(fc.array(edits, { minLength: 1, maxLength: 4 }), lists => {
      let board = freezeBoard(savedBoard());
      lists.forEach((list, i) => {
        const local = applyEdits(board, list, `r${i}-`), commands = diff(board, local);
        if (!commands.length || hitsKnownGap(board, local)) return;
        const text = serializeBoard(board), next = applyRequest(board, { id: `save-${i}`, commands }, actor.id);
        expect(serializeBoard(board)).toBe(text);
        expect(serializeBoard(parseBoard(serializeBoard(next)))).toBe(serializeBoard(next));
        board = freezeBoard(next);
      });
      // Undoing the last change starts from a frozen board too.
      const last = board.history.at(-1)!;
      if (last.revision > 2 && last.effects.every(e => ['title', 'object', 'field', 'order', 'connection', 'connection-field', 'asset'].includes(e.target))) {
        const undone = applyRequest(board, { id: 'undo', commands: [], revert: last.revision, expectedRevision: board.revision }, actor.id);
        expect(undone.history[0]).toBe(board.history[0]);
        expect(serializeBoard(parseBoard(serializeBoard(undone)))).toBe(serializeBoard(undone));
      }
    }), { numRuns: RUNS });
  });

  it('refuses malformed changes to a frozen board with a board error, and saves only boards that open again', () => {
    const base = freezeBoard(savedBoard());
    fc.assert(fc.property(malformedRequest, request => {
      let next: Board;
      try { next = applyRequest(base, request as never, actor.id); } catch (error) { expect(error).toBeInstanceOf(BoardError); return; }
      expect(serializeBoard(parseBoard(serializeBoard(next)))).toBe(serializeBoard(next));
    }), { numRuns: RUNS * 5 });
  });
});

describe('what a change adds is still checked in full', () => {
  const missing = `asset:${'a'.repeat(64)}`;
  it.each([
    ['an icon whose file is not on the board', [{ type: 'icon', participantId: 'host', icon: missing }]],
    ['a layer order that leaves an object out', [{ type: 'order', order: ['a', 'b'], expected: 1 }]],
    ['a layer order that names an object twice', [{ type: 'order', order: ['a', 'b', 'b'], expected: 1 }]],
    ['a parent that is not a container', [{ type: 'set', objectId: 'a', field: 'parent', value: 'b', expected: 1, incarnation: 1 }]],
  ] satisfies [string, Command[]][])('refuses %s', (_, commands) => {
    expect(() => save(diagram(), commands)).toThrow(BoardError);
  });
  it('refuses a participant admitted with no name', () => {
    const board = room(); board.participants['guest'] = { id: 'guest', kind: 'human', name: '' };
    expect(() => save(board, [create(object('a'))], 'guest')).toThrow('Invalid participant attribution.');
  });
  it('refuses an agent receipt that does not say what it answered', () => {
    expect(() => applyRequest(room(), { id: 'agent', commands: [create(object('a'))] }, 'bot', '2026-01-01T00:00:00.000Z',
      { basedOn: 0, agentReceipt: { fingerprint: 'f', result: undefined as never } })).toThrow('Invalid agent history receipt.');
  });
});
