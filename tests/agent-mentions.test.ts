import { expect, it } from 'vitest';
import { applyRequest, applyRequestWithResult, createBoard, type CreatedMessage, type Board, type ChangeRequest } from '../src/domain/board';
import { agentChain, agentMentions, MAX_AGENT_HOPS } from '../src/domain/agent-mentions';
import { object } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const }, guest = { id: 'guest', name: 'Guest', kind: 'human' as const };
const claude = { id: 'claude', name: 'Claude', kind: 'agent' as const }, codex = { id: 'codex', name: 'Codex', kind: 'agent' as const };
const agents = new Set([claude.id, codex.id]);

function board(): Board {
  let next = createBoard('Mentions', host);
  next.participants = { ...next.participants, [guest.id]: guest, [claude.id]: claude, [codex.id]: codex };
  next = applyRequest(next, { id: 'seed', commands: [{ type: 'create', object: object('note') }] }, host.id);
  return next;
}
const reports = new Map<string, CreatedMessage[]>();
const save = (current: Board, request: ChangeRequest, actor = guest.id) => { const result = applyRequestWithResult(current, request, actor); reports.set(request.id, result.createdMessages); return result.board; };
const list = (current: Board, requestId: string) => [...agentMentions(current, reports.get(requestId) ?? [], agents)];

it('skips a message whose author is no longer a participant', () => {
  const current = board();
  const message = { id: 'lost', authorId: 'missing', createdAt: current.createdAt, text: '@Claude', mentions: ['claude'] };
  expect([...agentMentions(current, [{ discussionId: 'thread', message }], agents)]).toEqual([]);
});

it('reads each message a saved change created, addressed to the first connected agent it mentions', () => {
  const saved = save(board(), { id: 'ask', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'one', text: '@Host @Codex @Claude check', mentions: [host.id, codex.id, claude.id] } } },
    { type: 'reply', discussionId: 'thread', message: { id: 'two', text: 'No agent here', mentions: [host.id] } },
    { type: 'reply', discussionId: 'thread', message: { id: 'three', text: '@Claude too', mentions: [claude.id] } },
  ] });
  expect(list(saved, 'ask')).toEqual([
    { discussionId: 'thread', messageId: 'one', agentId: codex.id },
    { discussionId: 'thread', messageId: 'three', agentId: claude.id },
  ]);
});

it('places a new board discussion message in the board discussion it joined', () => {
  const started = save(board(), { id: 'first', commands: [{ type: 'discuss', discussion: {
    id: 'board-thread', objectId: null, message: { id: 'hello', text: 'Hi', mentions: [] },
  } }] });
  const saved = save(started, { id: 'ask', commands: [{ type: 'discuss', discussion: {
    id: 'stale-thread', objectId: null, message: { id: 'ask-message', text: '@Codex review', mentions: [codex.id] },
  } }] });
  expect(list(saved, 'ask')).toEqual([{ discussionId: 'board-thread', messageId: 'ask-message', agentId: codex.id }]);
});

it('finds nothing for an unknown request, a message that names no agent, or a board with no connected agents', () => {
  const mention = { id: 'reply', discussionId: 'thread', message: { id: 'agent-says', text: 'Done', mentions: [host.id] } };
  const asked = save(board(), { id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'q', text: '@Codex', mentions: [codex.id] } } }] });
  const answered = save(asked, { id: 'agent-reply', commands: [{ type: 'reply', ...mention }] }, claude.id);
  expect(list(answered, 'missing')).toEqual([]);
  expect(list(answered, 'agent-reply')).toEqual([]);
  expect([...agentMentions(answered, reports.get('ask')!, new Set())]).toEqual([]);
});

/** A person asks Claude; each agent then answers the one before it, as FRAMES saves an answer: under its own ID, for the request's task. */
function chain(depth: number, mentioned?: readonly string[]) {
  let current = save(board(), { id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm0', text: '@Claude draw', mentions: [claude.id] } } }] });
  for (let hop = 1; hop <= depth; hop++) {
    const author = hop % 2 ? claude : codex;
    current = save(current, { id: `m${hop}`, taskId: `m${hop - 1}`, commands: [{ type: 'reply', discussionId: 'thread', message: { id: `m${hop}`, text: 'Over to you', mentions: hop === depth ? [...mentioned ?? [author === claude ? codex.id : claude.id]] : [] } }] }, author.id);
  }
  return current;
}

it('reads an agent reply that mentions another agent as that agent\'s request', () => {
  expect(list(chain(1), 'm1')).toEqual([{ discussionId: 'thread', messageId: 'm1', agentId: codex.id }]);
});

it('never reads an agent\'s mention of itself, and skips to the other agent it names', () => {
  expect(list(chain(1, [claude.id]), 'm1')).toEqual([]);
  expect(list(chain(1, [claude.id, codex.id]), 'm1')).toEqual([{ discussionId: 'thread', messageId: 'm1', agentId: codex.id }]);
});

it('counts the agent hops behind a message from the answers it continues, from a person to the latest agent', () => {
  const current = chain(4), hops = agentChain(current).hops, message = (id: string) => current.discussions[0]!.messages.find(item => item.id === id)!;
  expect(['m0', 'm1', 'm2', 'm3', 'm4'].map(id => hops(message(id)))).toEqual([0, 1, 2, 3, 4]);
  expect(MAX_AGENT_HOPS).toBe(2);
});

it('stops a handoff only from the third hop on, and only when it names another agent', () => {
  const stopped = (depth: number, mentioned?: readonly string[]) => {
    const current = chain(depth, mentioned);
    return agentChain(current).stopped(current.discussions[0]!.messages.at(-1)!);
  };
  expect([1, 2, 3, 4].map(depth => stopped(depth))).toEqual([false, false, true, true]);
  expect(stopped(3, [])).toBe(false);
  // At the third hop the author is Claude, so a mention of itself starts nothing and needs no notice.
  expect(stopped(3, [claude.id])).toBe(false);
  expect(stopped(3, [host.id])).toBe(false);
});

it('starts a new chain at each person\'s message, so the count does not carry over', () => {
  let current = chain(3);
  current = save(current, { id: 'again', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'again', text: '@Codex continue', mentions: [codex.id], replyTo: 'm3' } }] }, guest.id);
  expect(agentChain(current).hops(current.discussions[0]!.messages.at(-1)!)).toBe(0);
});
