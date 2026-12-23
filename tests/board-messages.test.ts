import { expect, it } from 'vitest';
import { applyRequestWithResult, parseBoard, serializeBoard, type Board, type Command, type NewMessage } from '../src/domain/board';
import { create, diagram, later, room, save, time } from './board-fixtures';
import { must, object } from './helpers';

const say = (id: string): NewMessage => ({ id, text: 'Hello', mentions: [] });
const discuss = (id: string, objectId: string | null, message: NewMessage): Command => ({ type: 'discuss', discussion: { id, objectId, message } });
const reply = (discussionId: string, message: NewMessage): Command => ({ type: 'reply', discussionId, message });
const topic = () => discuss('topic', 'b', say('first'));
const general = () => discuss('general', null, say('hello'));
const threads = () => save(diagram(), [topic(), general()]);
const archive: Command = { type: 'archive', discussionId: 'topic', archived: true };
const remove: Command = { type: 'delete-discussion', discussionId: 'topic' };
const react = (active: boolean): Command => ({ type: 'react', messageId: 'first', participantId: 'host', emoji: '👍', active });
const identity = 'Invalid or reused discussion identity.';

it('accepts up to 100 distinct selections and mentions, and 10,000 characters', () => {
  const base = room();
  const ids = Array.from({ length: 101 }, (_, i) => `user${i}`);
  for (const id of ids) base.participants[id] = { id, kind: 'human', name: id };
  const limit = ids.slice(0, 100);
  const post = { id: 'long', text: 'a'.repeat(10_000), mentions: limit, selection: limit };
  const board = save(base, [discuss('general', null, post)]);
  expect(board.discussions[0]?.messages[0]).toEqual({ ...post, authorId: 'host', createdAt: time });
  const send = (patch: object) => save(base, [discuss('general', null, { ...post, ...patch })]);
  for (const text of [null, '', '   ', 'a'.repeat(10_001)]) {
    expect(() => send({ text })).toThrow('Write a message of up to 10,000 characters.');
  }
  for (const mentions of [null, ids, ['guest', 'guest'], ['host', 'missing'], [['guest']]]) {
    expect(() => send({ mentions })).toThrow('Mentions must name a participant on this board.');
  }
  for (const selection of [null, ids, ['a', 'a'], ['a', '../notes']]) {
    expect(() => send({ selection })).toThrow('A message selection must list up to 100 board object IDs.');
  }
});

it('requires unique IDs across threads, messages, board items, tombstones and the same save', () => {
  const board = threads();
  const replied = save(board, [reply('topic', say('second'))]);
  expect(() => save(replied, [reply('topic', say('second'))])).toThrow(identity);
  expect(save(board, [discuss('general', null, say('another'))]).discussions).toHaveLength(2);
  for (const id of ['bad id', 'a', 'ab', 'topic', 'first', 'hello']) {
    expect(() => save(board, [reply('topic', say(id))])).toThrow(identity);
    expect(() => save(board, [discuss(id, 'a', say('new'))])).toThrow(identity);
  }
  expect(() => save(board, [discuss('same', 'a', say('same'))])).toThrow(identity);
  expect(() => save(board, [discuss('bad id', null, say('new'))])).toThrow(identity);
  expect(() => save(board, [reply('topic', say('duplicate')), reply('general', say('duplicate'))])).toThrow(identity);
  expect(() => save(board, [discuss('new', 'c', say('m')), reply('topic', say('new'))])).toThrow(identity);
  expect(() => save(board, [create(object('new')), reply('topic', say('new'))])).toThrow(identity);
  const removed = save(board, [remove]);
  for (const id of ['first', 'topic']) expect(() => save(removed, [reply('general', say(id))])).toThrow(identity);
  expect(() => save(board, [{ type: 'discuss', discussion: null } as never])).toThrow(identity);
  expect(() => save(board, [{ type: 'reply', message: null } as never])).toThrow(identity);
});

it('joins concurrent board posts, reserving only the created thread identity', () => {
  const beside = save(diagram(), [topic()]);
  expect(() => save(diagram(), [topic(), discuss('topic', null, say('duplicate'))])).toThrow(identity);
  expect(() => save(beside, [discuss('topic', null, say('another'))])).toThrow(identity);
  const board = save(room(), [general(), discuss('another', null, say('second')), create(object('another'))]);
  expect(board.discussions).toMatchObject([{ id: 'general', origin: { objectId: null, type: 'board', incarnation: 0 },
    messages: [{ id: 'hello' }, { id: 'second' }] }]);
  expect(save(board, [discuss('general', null, say('third'))]).discussions[0]?.messages).toHaveLength(3);
  const more = save(board, [discuss('draft', null, say('new')), create(object('draft'))]);
  expect(more.objects.at(-1)?.id).toBe('draft');
});

it('accepts only earlier replies from the same discussion and keeps selections on the reported message', () => {
  const base = threads();
  const post = { ...say('answer'), replyTo: 'first', selection: ['b', 'c'], mentions: ['guest'] };
  const request = { id: 'new', commands: [reply('topic', post), react(true)] };
  const result = applyRequestWithResult(base, request, 'host', later);
  expect(result.board.history.at(-1)?.effects[0]).toMatchObject({ target: 'message',
    before: { exists: false }, after: { exists: true, value: { id: 'answer' } } });
  expect(result.createdMessages).toEqual([{ discussionId: 'topic', message: { ...post, authorId: 'host', createdAt: later } }]);
  expect(applyRequestWithResult(result.board, request, 'host')).toEqual({ board: result.board, createdMessages: [] });
  expect(() => save(base, [reply('topic', { ...post, replyTo: '' })])).toThrow('Invalid reply message ID.');
  for (const command of [
    reply('topic', { ...post, replyTo: 'hello' }), reply('topic', { ...post, replyTo: 'answer' }), discuss('new', 'a', post),
  ]) expect(() => save(base, [command])).toThrow('A reply must reference an earlier message in this discussion.');
  expect(() => save(base, [reply('missing', say('new'))])).toThrow('This discussion is not on this board.');
  expect(() => save(base, [discuss('new', 'missing', say('new-m'))])).toThrow('A discussion must start from an object on this board.');
});

it('reports only surviving message creations, omitting later archive changes and a deleted conversation', () => {
  const base = threads();
  const result = applyRequestWithResult(base, { id: 'batch', commands: [reply('topic', say('gone')), remove, reply('general', say('kept'))] }, 'host', later);
  expect(result.createdMessages).toEqual([{ discussionId: 'general', message: { ...say('kept'), authorId: 'host', createdAt: later } }]);
  expect(result.board.tombstones).toEqual({ topic: 3, first: 3, gone: 3 });
  expect(result.board.history.at(-1)?.effects[1]).toEqual({
    target: 'discussion', discussionId: 'topic', beforeVersion: 0, after: { exists: false },
    before: { exists: true, value: { id: 'topic', createdBy: 'host', createdAt: later, messages: 2, origin: { objectId: 'b', type: 'note', incarnation: 1 } } },
  });
  expect(applyRequestWithResult(base, { id: 'archive', commands: [archive] }, 'guest').createdMessages).toEqual([]);
});

it('archives and reopens an object conversation, retaining its messages and ignoring repeated requests', () => {
  const base = threads(), closed = save(base, [archive], 'guest');
  expect(closed.discussions[0]?.archived).toEqual({ by: 'guest', at: later });
  expect(closed.discussions[1]).toEqual(base.discussions[1]);
  expect(closed.history.at(-1)?.effects).toMatchObject([{
    target: 'discussion', discussionId: 'topic', before: { exists: true, value: { messages: 1 } },
    after: { exists: true, value: { archived: { by: 'guest', at: later }, messages: 1 } },
  }]);
  expect(save(closed, [archive]).history.at(-1)?.effects).toEqual([]);
  expect(save(closed, [{ ...archive, archived: false }]).discussions).toEqual(base.discussions);
  for (const action of [archive, remove]) {
    expect(() => save(base, [{ ...action, discussionId: 'missing' }])).toThrow(expect.objectContaining({
      id: 'missing', status: 409, message: 'This discussion is not on this board.',
    }));
    expect(() => save(base, [{ ...action, discussionId: 'general' }])).toThrow('The board discussion stays open.');
    expect(() => save(base, [action, action])).toThrow('A change contains duplicate discussion operations.');
  }
  expect(() => save(base, [{ ...archive, archived: 1 } as never])).toThrow('Invalid discussion archive.');
});

it('journals adding and removing one reaction, ignoring unchanged requests', () => {
  const base = threads(), added = save(base, [react(true)]);
  const event = { target: 'reaction', messageId: 'first', participantId: 'host', emoji: '👍', discussionId: 'topic', beforeVersion: 0 };
  const on = { exists: true, value: true }, off = { exists: false };
  expect(added.history.at(-1)?.effects).toEqual([{ ...event, before: off, after: on }]);
  expect(save(added, [react(true)]).history.at(-1)?.effects).toEqual([]);
  const clear = save(added, [react(false)]);
  expect(clear.history.at(-1)?.effects).toEqual([{ ...event, before: on, after: off }]);
  expect(clear.discussions).toEqual(base.discussions);
  for (const patch of [{ messageId: '' }, { participantId: 'guest' }, { emoji: 'x' }, { active: 1 }]) {
    expect(() => save(base, [{ ...react(true), ...patch } as Command])).toThrow('Invalid message reaction.');
  }
  expect(() => save(base, [{ ...react(true), messageId: 'absent' } as Command])).toThrow('This message is not on this board.');
});

function reopen(board: Board, ...discussions: unknown[]) {
  return parseBoard(JSON.stringify({ ...board, discussions }));
}

it('rejects malformed, duplicated or misattributed discussions and archives on load', () => {
  const base = threads(), thread = must(base.discussions[0], 'object discussion'), global = must(base.discussions[1], 'board discussion');
  const archived = { by: 'host', at: later };
  const reject = (...items: unknown[]) => expect(() => reopen(base, ...items)).toThrow('Invalid or duplicate discussion.');
  reject(null);
  for (const patch of [
    { id: 'bad id' }, { id: 'a' }, { origin: null }, { createdBy: 'gone' }, { createdBy: ['host'] }, { createdAt: 'not a date' },
    { messages: [] }, { messages: null }, { messages: [null] }, { archived: null }, { archived: { ...archived, by: 'missing' } },
    { archived: { ...archived, by: ['host'] } }, { archived: { ...archived, at: 'wrong' } },
  ]) reject({ ...thread, ...patch });
  for (const patch of [{ type: 1 }, { objectId: 'x y' }, { incarnation: -1 }]) reject({ ...thread, origin: { ...thread.origin, ...patch } });
  for (const patch of [{ type: 'note' }, { incarnation: 1 }]) reject({ ...global, origin: { ...global.origin, ...patch } });
  reject({ ...global, archived });
  reject(thread, { ...thread, messages: global.messages });
  reject(global, { ...global, id: 'two', messages: thread.messages });
  reject(thread, { ...global, messages: thread.messages });
  expect(reopen(base, { ...thread, archived }, global).discussions[0]?.archived).toEqual(archived);
});

it('requires a valid saved message and an earlier reply target within its own thread', () => {
  const base = threads(), thread = must(base.discussions[0], 'object discussion');
  const answer = { ...say('answer'), replyTo: 'first', authorId: 'guest', createdAt: time };
  const read = (patch: object) => reopen(base, { ...thread, messages: [...thread.messages, { ...answer, ...patch }] });
  expect(read({}).discussions[0]?.messages[1]).toEqual(answer);
  for (const patch of [
    { id: '' }, { id: 'b' }, { text: '' }, { mentions: ['absent'] }, { selection: ['bad id'] },
    { replyTo: 'later' }, { replyTo: 'answer' }, { authorId: ['guest'] }, { authorId: 'missing' }, { createdAt: '2026-01-01' },
  ]) expect(() => read(patch)).toThrow('Invalid or duplicate discussion.');
});

it('accepts each reaction once with distinct known participants, and rejects invalid saved reactions', () => {
  const base = threads(), thread = must(base.discussions[0], 'object discussion');
  const read = (reactions: unknown) => reopen(base, { ...thread, messages: [{ ...thread.messages[0], reactions }] });
  const like = { emoji: '👍', participantIds: ['guest', 'host'] };
  const all = ['👍', '❤️', '🙌', '😂', '👀'].map(emoji => ({ ...like, emoji }));
  expect(read(all).discussions[0]?.messages[0]?.reactions).toEqual(all);
  for (const bad of [
    null, [null], [like, like], [...all, like], [{ ...like, emoji: '⭐' }],
    ...[null, [], ['guest', 'guest'], ['guest', 'unknown'], [['guest']]].map(participantIds => [{ ...like, participantIds }]),
  ]) expect(() => read(bad)).toThrow('Invalid or duplicate discussion.');
});

it('archives or removes a later thread without touching the first, and replies to one message among several', () => {
  const board = save(diagram(), [general(), topic(), reply('topic', say('second'))]);
  expect(save(board, [archive]).discussions[1]?.archived).toEqual({ by: 'host', at: later });
  expect(save(board, [remove]).discussions).toEqual([board.discussions[0]]);
  const answer = { ...say('answer'), replyTo: 'second' };
  expect(applyRequestWithResult(board, { id: 'new', commands: [reply('topic', answer)] }, 'host', later).createdMessages)
    .toEqual([{ discussionId: 'topic', message: { ...answer, authorId: 'host', createdAt: later } }]);
  expect(save(board, [reply('topic', answer)]).discussions[1]?.messages[2]).toMatchObject(answer);
  expect(board.history.at(-1)?.effects[0]).toMatchObject({ target: 'discussion', after: { exists: true, value: board.discussions[0] } });
});

it('saves up to three quick replies on an agent message and shows them on reopening', () => {
  const asked = save(room(), [discuss('topic', null, say('ask'))]);
  const options = ['Shorter', 'Punchier', 'More playful'];
  const answered = save(asked, [reply('topic', { id: 'answer', text: 'Which direction?', mentions: [], suggestions: options })], 'bot');
  expect(answered.discussions[0]?.messages[1]).toMatchObject({ id: 'answer', authorId: 'bot', suggestions: options });
  expect(parseBoard(JSON.stringify(answered)).discussions[0]?.messages[1]?.suggestions).toEqual(options);
  expect(save(asked, [reply('topic', { id: 'plain', text: 'Done', mentions: [] })], 'bot').discussions[0]?.messages[1]).not.toHaveProperty('suggestions');
});

it('refuses quick replies a person sends, and any that are not one to three short single-line options', () => {
  const asked = save(room(), [discuss('topic', null, say('ask'))]);
  const send = (suggestions: unknown, actor = 'bot') => save(asked, [reply('topic', { id: 'answer', text: 'Which?', mentions: [], suggestions } as NewMessage)], actor);
  expect(() => send(['Shorter'], 'guest')).toThrow('Only an agent can offer quick replies.');
  const message = 'Offer one to 3 different quick replies of up to 40 characters, each on one line and without @.';
  for (const bad of [[], ['a', 'b', 'c', 'd'], ['  '], ['x'.repeat(41)], ['Same', 'same'], ['Two\nlines'], ['Two\u2028lines'], ['Ask @Host'], [7], 'Shorter']) {
    expect(() => send(bad)).toThrow(message);
  }
  expect(send(['x'.repeat(40)]).discussions[0]?.messages[1]?.suggestions).toEqual(['x'.repeat(40)]);
});

it('rejects a saved board whose quick replies are malformed', () => {
  const asked = save(room(), [discuss('topic', null, say('ask'))]);
  const answered = save(asked, [reply('topic', { id: 'answer', text: 'Which?', mentions: [], suggestions: ['Shorter'] })], 'bot');
  const [thread] = answered.discussions;
  const reopenWith = (suggestions: unknown) => reopen(answered, { ...thread, messages: [thread!.messages[0], { ...thread!.messages[1], suggestions }] });
  expect(reopenWith(['Shorter', 'Longer']).discussions[0]?.messages[1]?.suggestions).toEqual(['Shorter', 'Longer']);
  for (const bad of [[], ['a', 'b', 'c', 'd'], [''], ['x'.repeat(41)], ['A', 'a'], 'Shorter']) expect(() => reopenWith(bad)).toThrow('Invalid or duplicate discussion.');
  const byPerson = { ...thread, messages: [{ ...thread!.messages[0], suggestions: ['Shorter'] }, thread!.messages[1]] };
  expect(() => reopen(answered, byPerson)).toThrow('Invalid or duplicate discussion.');
});

const loop: [number, number][] = [[0, 0], [300, 0], [300, 200]];
const circled = (area: unknown) => reply('topic', { ...say('asked'), area } as NewMessage);
const areaRule = 'A circled area is 3 to 64 points on the board with up to 500 object IDs.';

it('keeps a circled area on the message through saving and reloading, without anything else it carried', () => {
  const area = { points: loop, objectIds: ['b', 'removed-since'] };
  const saved = save(threads(), [circled({ ...area, path: 'C:/secret', points: loop })]);
  const message = must(saved.discussions[0]?.messages[1], 'message');
  expect(message.area).toEqual(area);
  expect(parseBoard(serializeBoard(saved)).discussions[0]?.messages[1]?.area).toEqual(area);
  // Older messages have none, and load as they were.
  expect(saved.discussions[0]?.messages[0]).not.toHaveProperty('area');
});

it('takes an area of 64 points and 500 objects, and refuses a larger or broken one', () => {
  const points = Array.from({ length: 64 }, (_, i): [number, number] => [i, -1e7]);
  const objectIds = Array.from({ length: 500 }, (_, i) => `object-${i}`);
  expect(save(threads(), [circled({ points, objectIds })]).discussions[0]?.messages[1]?.area?.points).toHaveLength(64);
  const good = { points: loop, objectIds: ['b'] };
  for (const area of [
    null, 'area', {}, { ...good, points: loop.slice(1) }, { ...good, points: [...points, [0, 0]] }, { ...good, points: [[0, 0], [1, 1], [2]] },
    { ...good, points: [[0, 0], [1, 1], [2, '2']] }, { ...good, points: [[0, 0], [1, 1], [2, 1e7 + 1]] }, { ...good, points: [[0, 0], [1, 1], [2, null]] },
    { ...good, objectIds: [] }, { ...good, objectIds: ['b', 'b'] }, { ...good, objectIds: ['../notes'] }, { ...good, objectIds: [...objectIds, 'one-more'] },
  ]) expect(() => save(threads(), [circled(area)]), JSON.stringify(area)?.slice(0, 80)).toThrow(areaRule);
  const saved = save(threads(), [circled(good)]);
  const broken = JSON.parse(serializeBoard(saved));
  broken.discussions[0].messages[1].area.points = [[0, 0]];
  expect(() => parseBoard(JSON.stringify(broken))).toThrow('Invalid or duplicate discussion.');
});
