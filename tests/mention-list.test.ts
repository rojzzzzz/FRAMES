import { expect, it } from 'vitest';
import { applyRequest, createBoard, pendingMessage, type Board } from '../src/domain/board';
import { mentionExcerpt, mentionList } from '../src/client/discussion';
import { must, object  } from './helpers';

const me = { id: 'me', name: 'Ana', kind: 'human' as const }, luis = { id: 'luis', name: 'Luis', kind: 'human' as const };
const none: ReadonlySet<string> = new Set(), untouched = { cleared: none, read: none };
const at = (minute: number) => `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`;

function board(): Board {
  const b = applyRequest(createBoard('Mentions', me), { id: 'add-note', commands: [{ type: 'create', object: object('note') }] }, me.id);
  b.participants[luis.id] = luis;
  return b;
}
/** `by` writes a message at a minute past ten, in the board discussion or about an object. */
const say = (b: Board, id: string, minute: number, { by = luis.id, mentions = [me.id], objectId = null as string | null } = {}) => {
  const discussion = b.discussions.find(d => d.origin.objectId === objectId), message = { id, text: id, mentions };
  return applyRequest(b, { id: 'save-' + id, commands: [discussion
    ? { type: 'reply', discussionId: discussion.id, message }
    : { type: 'discuss', discussion: { id: 'thread-' + id, objectId, message } }] }, by, at(minute));
};
const listed = (b: Board, view: Parameters<typeof mentionList>[2] = untouched) => mentionList(b, me.id, view).map(m => m.message.id);

it('lists the messages others wrote that mention you, from every discussion, newest first', () => {
  let b = say(board(), 'first', 1);
  b = say(b, 'on-note', 3, { objectId: 'note' });
  b = say(b, 'second', 2);
  b = say(b, 'mine', 4, { by: me.id });
  b = say(b, 'for-someone-else', 5, { by: me.id, mentions: [luis.id] });
  b = say(b, 'no-mention', 6, { mentions: [] });
  expect(mentionList(b, me.id, untouched).map(m => [m.message.id, m.objectId, m.message.authorId, m.message.createdAt])).toEqual([
    ['on-note', 'note', 'luis', at(3)],
    ['second', null, 'luis', at(2)],
    ['first', null, 'luis', at(1)],
  ]);
});

it('keeps an opened mention in the list as read', () => {
  const b = say(say(board(), 'old', 1), 'new', 2);
  expect(mentionList(b, me.id, { cleared: none, read: new Set(['old']) }).map(m => [m.message.id, m.unread])).toEqual([
    ['new', true],
    ['old', false],
  ]);
});

it('leaves out the messages you cleared, except a request whose agent change you have not decided', () => {
  const agent = { id: 'agent', name: 'Claude', kind: 'agent' as const };
  let b = board();
  b.participants[agent.id] = agent;
  b = say(say(b, 'gone', 1), 'request', 2, { mentions: [me.id, agent.id] });
  b = applyRequest(b, { id: 'answer', taskId: 'request', commands: [] }, agent.id, at(3), {
    basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Mine', proposed: 'Theirs', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
  expect(listed(b, { cleared: new Set(['gone', 'request']), read: none })).toEqual(['request']);
});

it('leaves out a message still waiting to be saved', () => {
  const b = say(board(), 'saved', 1);
  must(b.discussions[0], 'b.discussions[0]').messages.push(pendingMessage({ id: 'waiting', text: 'waiting', mentions: [me.id] }, at(2)));
  expect(listed(b)).toEqual(['saved']);
});

it('starts the excerpt near your mention when a long message mentions you late', () => {
  const excerpt = (text: string) => {
    const b = say(board(), 'm', 1);
    return mentionExcerpt({ ...must(must(b.discussions[0], 'b.discussions[0]').messages[0], 'nested array entry'), text }, me.id, b).map(part => part.text).join('');
  };
  expect(excerpt('@Ana can you check?')).toBe('@Ana can you check?');
  expect(excerpt('The launch moved to Friday, so the budget and the owners of every part changed. @Ana please confirm.'))
    .toBe('… and the owners of every part changed. @Ana please confirm.');
});
