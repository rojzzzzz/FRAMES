import { expect, it } from 'vitest';
import { applyRequest, createBoard, type Board } from '../src/domain/board';
import { agentTasks } from '../src/domain/agent-task';
import { must, object  } from './helpers';

const human = { id: 'host', name: 'Host', kind: 'human' as const }, agent = { id: 'agent', name: 'Claude', kind: 'agent' as const };

/** A note with a human edit, and a request to @Claude about it. */
function asked(): Board {
  let board = createBoard('Tasks', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  const note = must(board.objects[0], 'board.objects[0]');
  board = applyRequest(board, { id: 'edit', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Human title', expected: note.versions.text, incarnation: note.incarnation }] }, human.id);
  return applyRequest(board, { id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'request', text: 'Retitle this, @Claude', mentions: ['agent'] } } }] }, human.id);
}
const write = (board: Board, id: string) => applyRequest(board, { id, taskId: 'request', commands: [{ type: 'create', object: object(`made-${id}`) }] }, agent.id);
const answer = (board: Board, id = 'answer') => applyRequest(board, { id, taskId: 'request', commands: [{ type: 'reply', discussionId: 'thread', message: { id, text: 'Done', mentions: [] } }] }, agent.id);
const propose = (board: Board) => applyRequest(board, { id: 'late', taskId: 'request', commands: [] }, agent.id, undefined, {
  basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Human title', proposed: 'Agent title', reason: 'changed' }],
  agentReceipt: { fingerprint: 'f', result: {} },
});

it('associates an applied text review with its proposer even alongside unrelated edits', () => {
  const board = applyRequest(asked(), { id: 'rewrite', taskId: 'request', commands: [
    { type: 'set', objectId: 'note', incarnation: 1, field: 'geometry', value: { x: 30 }, expected: 1 },
    { type: 'set', objectId: 'note', incarnation: 1, field: 'text', value: 'New title', expected: 2 },
  ] }, agent.id);
  expect(agentTasks(board).get('request')).toMatchObject({ proposer: 'agent', created: [] });
});

it('excludes moves, removals and reactions from created objects and distinguishes edits from answers', () => {
  // A change ID can also name a message. Only sending that message counts as an answer.
  const moved = applyRequest(asked(), { id: 'request', taskId: 'request', commands: [
    { type: 'react', messageId: 'request', participantId: 'agent', emoji: '👍', active: true },
    { type: 'set', objectId: 'note', incarnation: 1, field: 'geometry', value: { y: 20 }, expected: 1 },
    { type: 'reply', discussionId: 'thread', message: { id: 'progress', text: 'Working', mentions: [] } },
  ] }, agent.id);
  const removed = applyRequest(moved, { id: 'remove', taskId: 'request', commands: [
    { type: 'delete', objectId: 'note', incarnation: 1, expected: 4 },
  ] }, agent.id);
  const task = agentTasks(removed).get('request')!;
  expect(task.result).toBeUndefined();
  expect(task.proposer).toBeUndefined();
  expect(task.created).toEqual([]);
  expect(task.writes.map(entry => entry.id)).toEqual(['request', 'remove']);
});

it('recognizes a saved answer alongside another effect in the same change', () => {
  const board = applyRequest(asked(), { id: 'answer', taskId: 'request', commands: [
    { type: 'react', messageId: 'request', participantId: 'agent', emoji: '👍', active: true },
    { type: 'reply', discussionId: 'thread', message: { id: 'answer', text: 'Done', mentions: [] } },
  ] }, agent.id);
  expect(agentTasks(board).get('request')).toMatchObject({ result: { id: 'answer' }, writes: [] });
});

it('does not count replacing a whole object in saved history as a creation', () => {
  const board = asked();
  const original = must(board.objects[0], 'existing note');
  board.history.push({
    id: 'replace', revision: 4, actorId: 'agent', timestamp: board.updatedAt, kind: 'change', taskId: 'request',
    effects: [{ target: 'object', objectId: 'note', beforeVersion: 2,
      before: { exists: true, value: original }, after: { exists: true, value: { ...original, name: 'Replaced' } } }],
  });
  expect(agentTasks(board).get('request')?.created).toEqual([]);
});

it('has no task for a request no agent has saved anything for', () => {
  expect(agentTasks(asked()).size).toBe(0);
});

it('reads a finished task: its request, answer, writes, created objects and the agent that left a decision', () => {
  const board = answer(propose(write(asked(), 'first')));
  const task = agentTasks(board).get('request')!;
  expect(task.request).toMatchObject({ id: 'request', authorId: human.id });
  expect(task.discussion.id).toBe('thread');
  expect(task.result).toMatchObject({ id: 'answer', text: 'Done', authorId: agent.id });
  expect(task.writes.map(entry => entry.id)).toEqual(['first', 'late']);
  expect(task.created).toEqual(['made-first']);
  expect(task.proposer).toBe(agent.id);
});

it('reads a task that changed the board without saving an answer as unfinished', () => {
  const task = agentTasks(write(asked(), 'first')).get('request')!;
  expect(task.result).toBeUndefined();
  expect(task.writes.map(entry => entry.id)).toEqual(['first']);
  expect(task.proposer).toBeUndefined();
});

it('counts only a saved message as the answer, whatever the change is called', () => {
  // An agent's own board tools choose the change ID, but cannot post a message.
  const task = agentTasks(write(asked(), 'agent-result-forged')).get('request')!;
  expect(task.result).toBeUndefined();
  expect(task.created).toEqual(['made-agent-result-forged']);
});

it('has no task for agent changes that name no saved request', () => {
  const board = applyRequest(asked(), { id: 'loose', taskId: 'elsewhere', commands: [{ type: 'create', object: object('loose') }] }, agent.id);
  expect(agentTasks(board).size).toBe(0);
});
