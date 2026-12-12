import { expect, it } from 'vitest';
import { applyRequest, applyRequestWithResult, createBoard, type CreatedMessage, type Board, type ChangeRequest } from '../src/domain/board';
import { agentMentions } from '../src/domain/agent-mentions';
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

it('finds nothing for an unknown request, a change by an agent, or a board with no connected agents', () => {
  const mention = { id: 'reply', discussionId: 'thread', message: { id: 'agent-says', text: '@Codex hi', mentions: [codex.id] } };
  const asked = save(board(), { id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'q', text: '@Codex', mentions: [codex.id] } } }] });
  const answered = save(asked, { id: 'agent-reply', commands: [{ type: 'reply', ...mention }] }, claude.id);
  expect(list(answered, 'missing')).toEqual([]);
  expect(list(answered, 'agent-reply')).toEqual([]);
  expect([...agentMentions(answered, reports.get('ask')!, new Set())]).toEqual([]);
});
