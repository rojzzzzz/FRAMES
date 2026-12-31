import { expect, it } from 'vitest';
import { diff, overlay, pendingMessage, type Command, type NewMessage } from '../src/domain/board';
import { create, diagram, link, room, save, time } from './board-fixtures';
import { must, object } from './helpers';

const message = (id: string) => ({ id, text: `Message ${id}`, mentions: ['guest'] } satisfies NewMessage);
const discuss = (objectId: string | null, id: string, first = message(id + '-1')): Command =>
  ({ type: 'discuss', discussion: { id, objectId, message: first } });
const reply = (discussionId: string, id: string): Command => ({ type: 'reply', discussionId, message: message(id) });
const asset: Command = { type: 'asset', asset: { id: 'c'.repeat(64), name: 'file.png', size: 42, mediaType: 'image/png' } };
const remove = (objectId: string): Command => ({ type: 'delete', objectId, incarnation: 1, expected: 1 });
const disconnect = (connectionId: string): Command => ({ type: 'disconnect', connectionId, incarnation: 1, expected: 1 });

it('extracts title and profile edits, including an unsaved participant, without treating blanks as renames', () => {
  const base = room();
  const edits: Command[] = [
    { type: 'set-title', title: 'Draft', expected: 0 },
    { type: 'rename', participantId: 'host', name: 'Alex' },
    { type: 'icon', participantId: 'host', icon: 'stamps/bolt', ifFree: true },
    { type: 'icon', participantId: 'new', icon: 'faces/shy', ifFree: true },
    { type: 'rename', participantId: 'other', name: 'Other' },
  ];
  const local = overlay(base, edits);
  expect(local.title).toBe('Draft');
  expect(local.participants['host']).toEqual({ id: 'host', name: 'Alex', kind: 'human', icon: 'stamps/bolt' });
  delete must(local.participants['guest'], 'guest').icon;
  expect(diff(base, local)).toEqual(edits);
  expect(base.title).toBe('Room');
});

it('emits only semantic geometry and changed optional style fields, preserving explicit zero', () => {
  const base = diagram(), b = must(base.objects[1], 'note');
  b.geometry = { ...b.geometry, ...{ measurement: 12 } };
  b.style = { ...b.style, strokeWidth: 2, textOpacity: 90, ...{ plugin: true } };
  const local = overlay(base, [
    { type: 'set', objectId: 'b', incarnation: 1, expected: 1, field: 'geometry', value: { x: 8, y: 16, rotation: 45 } },
    { type: 'set', objectId: 'b', incarnation: 1, expected: 1, field: 'style', value: { textOpacity: 0, textStyle: 'italic' } },
  ]);
  expect(diff(base, local)).toStrictEqual([
    { type: 'set', objectId: 'b', incarnation: 1, expected: 1, field: 'geometry', value: { x: 8, y: 16, width: 240, height: 180, rotation: 45 } },
    { type: 'set', objectId: 'b', incarnation: 1, expected: 1, field: 'style',
      value: { color: '#26382f', fill: '#f6e8a6', stroke: 'transparent', textOpacity: 0, textStyle: 'italic' } },
  ]);
});

it('distinguishes empty, primitive, list and record values in future style data', () => {
  const base = diagram(), style = must(base.objects[0], 'section').style;
  const local = structuredClone(base), changed = must(local.objects[0], 'section').style;
  for (const [before, after] of [[null, {}], [{}, null], [1, {}], [{}, 2], [[], {}], [{ a: 1 }, { b: 1 }], [{}, { a: 1 }]]) {
    style.textStyle = before;
    changed.textStyle = after;
    expect(diff(base, local)).toMatchObject([{ type: 'set', field: 'style', value: { textStyle: after } }]);
  }
});

it('distinguishes a natural append from an explicit layer change after deletion', () => {
  const base = diagram(), item = object('new');
  const local = overlay(base, [remove('b'), create(item)]);
  expect(local.connections).toEqual([]);
  expect(local.order).toEqual(['a', 'c', 'new']);
  const edits = [disconnect('ab'), disconnect('bc'), remove('b'), create(item)];
  expect(diff(base, local)).toEqual(edits);
  const order: Command = { type: 'order', order: ['a', 'new', 'c'], expected: 1 };
  expect(diff(base, overlay(local, [order]))).toEqual([...edits, order]);
});

it('lifts direct children to the removed group’s parent in canvas position and keeps unrelated links', () => {
  const base = diagram();
  const local = overlay(base, [
    create({ ...object('group', 'group'), parent: 'a' }),
    { type: 'set', objectId: 'b', field: 'parent', value: 'group', incarnation: 1, expected: 1 },
    remove('group'),
  ]);
  expect(local.objects[1]).toMatchObject({ id: 'b', parent: 'a', geometry: { x: 200, y: 200 } });
  expect(local.connections).toEqual(base.connections);
  const lifted = overlay(local, [remove('a')]);
  expect(lifted.objects[0]).toMatchObject({ id: 'b', parent: null, geometry: { x: 300, y: 300 } });
  expect(lifted.connections).toEqual([base.connections[1]]);
  expect(overlay(lifted, [remove('missing')])).toEqual(lifted);
});

it('emits full connector fields, detaching before connecting and ignoring extension data', () => {
  const base = diagram(), original = must(base.connections[1], 'bc');
  original.style = { ...original.style, ...{ future: true } };
  const edits: Command[] = [
    disconnect('ab'),
    { type: 'set-connection', connectionId: 'bc', field: 'ends', incarnation: 1, expected: 1, value: link('ac', 'a', 'c').ends },
    { type: 'set-connection', connectionId: 'bc', field: 'label', incarnation: 1, expected: 1, value: 'Edited' },
    { type: 'set-connection', connectionId: 'bc', field: 'style', incarnation: 1, expected: 1, value: { stroke: '#223344', arrow: 'both' } },
    { type: 'connect', connection: link('ba', 'b', 'a') },
  ];
  const local = overlay(base, edits);
  expect(local.connections.map(c => c.id)).toEqual(['bc', 'ba']);
  expect(diff(base, local)).toEqual(edits);
  expect(base.connections[1]?.label).toBe('bc');
});

it('adds only new assets and retains the saved provenance when one is reused', () => {
  const base = room();
  const local = overlay(base, [asset]);
  expect(local.assets['c'.repeat(64)]).toMatchObject({
    path: `assets/${'c'.repeat(64)}.png`, provenance: { createdBy: 'host', createdAt: time },
  });
  expect(diff(base, local)).toEqual([asset]);
  const reused = overlay(local, [{ type: 'asset', asset: { ...asset.asset, name: 'different.png' } }]);
  expect(reused).toEqual(local);
  expect(diff(local, reused)).toEqual([]);
});

it('keeps an unsaved reply independent of its input, including selection and parent', () => {
  expect(pendingMessage(message('without'), time)).not.toHaveProperty('replyTo');
  const input = { ...message('m'), selection: ['a'], replyTo: 'before' };
  const pending = pendingMessage(input, time);
  input.selection.push('b');
  input.mentions.length = 0;
  expect(pending).toStrictEqual({ id: 'm', text: 'Message m', mentions: ['guest'], selection: ['a'],
    replyTo: 'before', authorId: '', createdAt: time });
});

it('places discussion commands after assets, before removal, and after creation for a new object', () => {
  const base = diagram(), add = create(object('next'));
  const local = overlay(base, [
    discuss('b', 'thread'), reply('thread', 'second'), remove('b'), asset,
    add, discuss('next', 'new'), reply('new', 'new-reply'),
  ]);
  expect(local.discussions[0]).toMatchObject({ id: 'thread', origin: { objectId: 'b', type: 'note', incarnation: 1 },
    createdBy: '', messages: [{ id: 'thread-1', authorId: '' }, { id: 'second', authorId: '' }] });
  expect(local.discussions[1]?.origin).toEqual({ objectId: 'next', type: 'note', incarnation: 0 });
  expect(diff(base, local)).toEqual([
    asset, discuss('b', 'thread'), reply('thread', 'second'), disconnect('ab'), disconnect('bc'), remove('b'),
    add, discuss('next', 'new'), reply('new', 'new-reply'),
  ]);
});

it('discards a discussion drafted for a missing object, keeping a saved thread after its object is gone', () => {
  const base = save(diagram(), [discuss('b', 'thread')]);
  const without = save(base, [disconnect('ab'), disconnect('bc'), remove('b')]);
  const local = overlay(without, [discuss('gone', 'lost'), reply('thread', 'kept'), create(object('added'))]);
  expect(local.discussions[1]?.origin).toEqual({ objectId: 'gone', type: 'object', incarnation: 0 });
  expect(diff(without, local)).toEqual([reply('thread', 'kept'), create(object('added'))]);
});

it('combines board-wide posts and reuses the saved board discussion even with a different draft ID', () => {
  const base = save(diagram(), [discuss('b', 'item'), discuss(null, 'global')]);
  const edit: Command = { type: 'set', objectId: 'c', incarnation: 1, expected: 1, field: 'text', value: 'Here' };
  const local = overlay(base, [discuss(null, 'other'), discuss(null, 'extra'), edit]);
  expect(local.discussions).toHaveLength(2);
  expect(local.discussions[1]?.messages.map(m => m.id)).toEqual(['global-1', 'other-1', 'extra-1']);
  must(local.discussions[1], 'board discussion').id = 'draft';
  expect(diff(base, local)).toEqual([discuss(null, 'draft', message('other-1')), discuss(null, 'draft', message('extra-1')), edit]);
  expect(diff(base, { ...base, discussions: [] })).toEqual([{ type: 'delete-discussion', discussionId: 'item' }]);
});

it('starts one board discussion for a draft with no existing thread', () => {
  const base = room(), local = overlay(base, [asset, discuss(null, 'new')]);
  expect(local.discussions[0]?.origin).toEqual({ objectId: null, type: 'board', incarnation: 0 });
  expect(diff(base, local)).toEqual([asset, discuss(null, 'new')]);
});

it('archives once, can unarchive, and deletes just the selected discussion', () => {
  const base = save(diagram(), [discuss('a', 'a-talk'), discuss('b', 'b-talk')]);
  const archive: Command = { type: 'archive', discussionId: 'b-talk', archived: true };
  const local = overlay(base, [archive]);
  expect(local.discussions[1]?.archived).toEqual({ by: '', at: expect.any(String) });
  expect(diff(base, local)).toEqual([archive]);
  const saved = save(base, [archive]);
  expect(overlay(saved, [archive])).toEqual(saved);
  const reopen = { ...archive, archived: false };
  const reopened = overlay(saved, [reopen]);
  expect(reopened.discussions[1]).not.toHaveProperty('archived');
  expect(diff(saved, reopened)).toEqual([reopen]);
  const removeThread: Command = { type: 'delete-discussion', discussionId: 'a-talk' };
  expect(diff(saved, overlay(saved, [removeThread]))).toEqual([removeThread]);
});

it('diffs reactions by participant and emoji including on newly added messages', () => {
  const react = (messageId: string, participantId: string, active: boolean, emoji: '👍' | '👀' = '👍'): Command =>
    ({ type: 'react', messageId, participantId, emoji, active });
  const initial = save(diagram(), [discuss('a', 'thread'), reply('thread', 'old'), react('old', 'host', true), react('old', 'host', true, '👀')]);
  const base = save(initial, [react('old', 'guest', true)], 'guest');
  const response = reply('thread', 'answer');
  const local = overlay(base, [
    response, react('thread-1', 'host', true), react('old', 'host', false), react('old', 'bot', true),
    react('answer', 'guest', true, '👀'), react('missing', 'host', true),
  ]);
  expect(diff(base, local)).toEqual([
    response, react('thread-1', 'host', true), react('old', 'host', false), react('old', 'bot', true),
    react('answer', 'guest', true, '👀'),
  ]);
  expect(diff(initial, overlay(initial, [react('old', 'host', false), react('old', 'host', false, '👀')]))).toEqual([
    react('old', 'host', false), react('old', 'host', false, '👀'),
  ]);
  const cleared = overlay(initial, [react('old', 'host', false), react('old', 'host', false, '👀')]);
  expect(cleared.discussions[0]?.messages[1]).not.toHaveProperty('reactions');
  expect(overlay(initial, [react('thread-1', 'guest', false)])).toEqual(initial);
  expect(diff(initial, base)).toEqual([react('old', 'guest', true)]);
});

it('rejects an unsupported operation in a local draft', () => {
  expect(() => overlay(room(), [{ type: 'unknown' } as never])).toThrow('Unhandled case: {"type":"unknown"}');
});

it('edits only the addressed connector and starts a separate object thread beside a board discussion', () => {
  const base = save(diagram(), [discuss(null, 'global')]);
  const change: Command = { type: 'set-connection', connectionId: 'bc', field: 'label', value: 'New', expected: 1, incarnation: 1 };
  const local = overlay(base, [change, discuss('b', 'other')]);
  expect(local.connections.map(c => c.label)).toEqual(['ab', 'New']);
  expect(local.discussions.map(d => d.origin.objectId)).toEqual([null, 'b']);
  expect(diff(base, local)).toEqual([discuss('b', 'other'), change]);
});

it('carries a circled area from an unsaved message to the command that saves it', () => {
  const area = { points: [[0, 0], [300, 0], [300, 200]] as [number, number][], objectIds: ['a'] };
  const input = { ...message('m'), area };
  const pending = pendingMessage(input, time);
  area.objectIds.push('b');
  expect(pending.area).toEqual({ points: [[0, 0], [300, 0], [300, 200]], objectIds: ['a'] });
});
