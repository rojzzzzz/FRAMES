import { must, object } from './helpers';
import { expect, it } from 'vitest';
import { applyRequest, createBoard, type Board } from '../src/domain/board';
import type { AgentTaskProgress } from '../src/domain/agent-task';
import { areaLabel, discussionThread, hasReply, originRemoval, type ThreadMessage } from '../src/client/discussion';

const human = { id: 'host', name: 'Host', kind: 'human' as const }, agent = { id: 'agent', name: 'Claude', kind: 'agent' as const };
const none: ReadonlySet<string> = new Set(), idle: ReadonlyMap<string, AgentTaskProgress> = new Map();

function board(): Board {
  const b = createBoard('Thread', human);
  b.participants[agent.id] = agent;
  return b;
}
const start = (b: Board, id: string) =>
  applyRequest(b, { id: 'save-' + id, commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id, text: id, mentions: [] } } }] }, human.id);
const reply = (b: Board, id: string, replyTo: string, by = human.id, taskId?: string) =>
  applyRequest(b, { id: taskId ? id : 'save-' + id, taskId, commands: [{ type: 'reply', discussionId: 'thread', message: { id, text: id, mentions: [], replyTo } }] }, by);
/** An agent's answer to a request, saved under the answer's own ID as FRAMES saves it. */
const answer = (b: Board, request: string, id: string) => reply(b, id, request, agent.id, request);
const progress = (requestId: string, status: AgentTaskProgress['status']): ReadonlyMap<string, AgentTaskProgress> =>
  new Map([[requestId, { taskId: requestId, requestId, agentId: agent.id, agentName: 'Claude', status }]]);
const ids = (nodes: readonly ThreadMessage[]) => nodes.map(node => node.message.id);

it('nests replies under what they answer and counts every reply in a branch', () => {
  let b = start(board(), 'root');
  b = reply(b, 'a', 'root'); b = reply(b, 'b', 'a'); b = reply(b, 'c', 'root');
  const { roots } = discussionThread(b, null, { cleared: none, progress: idle });
  expect(ids(roots)).toEqual(['root']);
  expect(ids(must(roots[0], 'roots[0]').replies)).toEqual(['a', 'c']);
  expect(ids(must(must(roots[0], 'roots[0]').replies[0], 'nested array entry').replies)).toEqual(['b']);
  expect(must(roots[0], 'roots[0]').count).toBe(3);
  expect(must(must(roots[0], 'roots[0]').replies[0], 'nested array entry').quotes?.id).toBe('root');
});

it('attaches an agent answer to its request instead of nesting it, and counts replies to the answer', () => {
  let b = start(board(), 'request');
  b = answer(b, 'request', 'answer');
  b = reply(b, 'thanks', 'answer');
  b = reply(b, 'more', 'request');
  b = reply(b, 'also', 'more');
  const { roots } = discussionThread(b, null, { cleared: none, progress: idle });
  expect(ids(roots)).toEqual(['request']);
  const [request] = roots;
  expect(ids(must(request, 'request').replies)).toEqual(['more']);
  expect(must(request, 'request').agent?.name).toBe('Claude');
  expect(must(request, 'request').agent?.answer?.message.id).toBe('answer');
  expect(ids(must(request, 'request').agent!.answer!.replies)).toEqual(['thanks']);
  expect(must(request, 'request').agent?.answer?.count).toBe(1);
  // A branch counts the replies its messages' answers received.
  expect(must(request, 'request').count).toBe(2);
});

it('counts replies to an answer given inside a branch', () => {
  let b = start(board(), 'root');
  b = reply(b, 'request', 'root');
  b = answer(b, 'request', 'answer');
  b = reply(b, 'thanks', 'answer');
  const { roots } = discussionThread(b, null, { cleared: none, progress: idle });
  expect(ids(must(roots[0], 'roots[0]').replies)).toEqual(['request']);
  expect(must(roots[0], 'roots[0]').count).toBe(2);
});

it('shows a running request with its status before any answer', () => {
  const b = start(board(), 'request');
  const thread = discussionThread(b, null, { cleared: none, progress: progress('request', 'active') });
  expect(must(thread.roots[0], 'thread.roots[0]').agent).toEqual({ name: 'Claude', progress: expect.objectContaining({ status: 'active' }) });
  expect(thread.running).toBe(true);
  expect(discussionThread(b, null, { cleared: none, progress: progress('request', 'failed') }).running).toBe(false);
});

it('never clears a running request, so its outcome is not lost', () => {
  let b = start(board(), 'request');
  b = start(b, 'other');
  expect(discussionThread(b, null, { cleared: none, progress: progress('request', 'queued') }).clearable).toEqual(['other']);
  expect(discussionThread(b, null, { cleared: none, progress: progress('request', 'completed') }).clearable).toEqual(['request', 'other']);
});

it('leaves cleared messages out, and a reply to a cleared message becomes a root that still quotes it', () => {
  let b = start(board(), 'root');
  b = reply(b, 'child', 'root');
  const thread = discussionThread(b, null, { cleared: new Set(['root']), progress: idle });
  expect(ids(thread.roots)).toEqual(['child']);
  expect(must(thread.roots[0], 'thread.roots[0]').quotes?.id).toBe('root');
  expect(thread.messages.map(m => m.id)).toEqual(['child']);
  expect(thread.clearable).toEqual(['child']);
});

it('shows a cleared request and its answer to someone who opens that request', () => {
  let b = start(board(), 'request');
  b = answer(b, 'request', 'answer');
  const cleared = new Set(['request', 'answer']);
  expect(discussionThread(b, null, { cleared, progress: idle }).roots).toEqual([]);
  const opened = discussionThread(b, null, { cleared, progress: idle, requestId: 'request' });
  expect(ids(opened.roots)).toEqual(['request']);
  expect(must(opened.roots[0], 'opened.roots[0]').agent?.answer?.message.id).toBe('answer');
});

it('has no removal notice when an object has no discussion', () => {
  expect(originRemoval(board(), undefined)).toBeUndefined();
});

it('counts a reply as one even when the reader has cleared it from view', () => {
  let b = answer(start(board(), 'request'), 'request', 'answer');
  expect(hasReply(b, 'answer')).toBe(false);
  b = reply(b, 'thanks', 'answer');
  expect(hasReply(b, 'answer')).toBe(true);
  expect(discussionThread(b, null, { cleared: new Set(['thanks']), progress: idle }).messages.map(message => message.id)).not.toContain('thanks');
});

const codex = { id: 'codex', name: 'Codex', kind: 'agent' as const };
/** A person asks Claude; Claude answers handing over to Codex, Codex to Claude, and so on, each answer being the next request. */
function handoffs(count: number) {
  let b = board();
  b.participants[codex.id] = codex;
  b = start(b, 'm0');
  for (let hop = 1; hop <= count; hop++) {
    const by = hop % 2 ? agent : codex, other = hop % 2 ? codex : agent;
    b = applyRequest(b, { id: `m${hop}`, taskId: `m${hop - 1}`, commands: [{ type: 'reply', discussionId: 'thread', message: { id: `m${hop}`, text: `Over to @${other.name}`, mentions: [other.id] } }] }, by.id);
  }
  return b;
}

it('shows each agent that took over under the answer that handed it the work', () => {
  const { roots } = discussionThread(handoffs(2), null, { cleared: none, progress: idle });
  const first = must(roots[0], 'root').agent, second = first?.answer?.agent;
  expect([first?.name, first?.answer?.message.id, second?.name, second?.answer?.message.id]).toEqual(['Claude', 'm1', 'Codex', 'm2']);
  expect(first?.answer?.agent?.answer?.agent).toBeUndefined();
});

it('shows the agent that is queued behind a handoff before it has answered', () => {
  const b = handoffs(1), queued: ReadonlyMap<string, AgentTaskProgress> = new Map([['m1', { taskId: 'm1', requestId: 'm1', agentId: codex.id, agentName: 'Codex', status: 'queued' }]]);
  const { roots } = discussionThread(b, null, { cleared: none, progress: queued });
  expect(must(roots[0], 'root').agent?.answer?.agent).toMatchObject({ name: 'Codex', progress: { status: 'queued' } });
});

it('marks only the answer that tried a third hop as a stopped handoff', () => {
  const { roots } = discussionThread(handoffs(3), null, { cleared: none, progress: idle });
  const first = must(roots[0], 'root').agent!, third = first.answer!.agent!.answer!.agent!.answer!;
  expect([first.answer!.stopped, first.answer!.agent!.answer!.stopped, third.stopped]).toEqual([undefined, undefined, true]);
});

it('calls a circled area by the one object in it, or by how many there are', () => {
  const b = applyRequest(board(), { id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch plan' } } }] }, human.id);
  const points: [number, number][] = [[0, 0], [1, 0], [1, 1]];
  expect(areaLabel(b, { points, objectIds: ['plan', 'other'] })).toBe('2 objects');
  expect(areaLabel(b, { points, objectIds: ['plan'] })).toBe('Launch plan');
  // It keeps the name after the object is removed; one the board never held has none.
  const removed = applyRequest(b, { id: 'gone', commands: [{ type: 'delete', objectId: 'plan', expected: must(b.objects[0], 'b.objects[0]').revision, incarnation: must(b.objects[0], 'b.objects[0]').incarnation! }] }, human.id);
  expect(areaLabel(removed, { points, objectIds: ['plan'] })).toBe('Launch plan');
  expect(areaLabel(b, { points, objectIds: ['never'] })).toBe('1 object');
});
