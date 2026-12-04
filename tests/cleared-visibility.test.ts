import { expect, it } from 'vitest';
import { applyRequest, createBoard, type Board } from '../src/domain/board';
import { agentTaskResultPrefix } from '../src/domain/agent-task';
import { hiddenMessages } from '../src/client/discussion';
import { object } from './helpers';

const human = { id: 'host', name: 'Host', kind: 'human' as const }, agent = { id: 'agent', name: 'Claude', kind: 'agent' as const };
const result = agentTaskResultPrefix + 'one';

/** A request an agent answered, leaving a change someone still has to decide. */
function answered(): Board {
  let board = createBoard('Cleared', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  const note = board.objects[0];
  board = applyRequest(board, { id: 'edit', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Human title', expected: note.versions.text, incarnation: note.incarnation }] }, human.id);
  board = applyRequest(board, { id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'request', text: 'Retitle this, @Claude', mentions: ['agent'] } } }] }, human.id);
  board = applyRequest(board, { id: result, taskId: 'request', commands: [{ type: 'reply', discussionId: 'thread', message: { id: result, text: 'Proposed', mentions: [] } }] }, agent.id);
  return applyRequest(board, { id: 'late', taskId: 'request', commands: [] }, agent.id, undefined, {
    basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Human title', proposed: 'Agent title', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
}
const cleared = new Set(['request', result]);

it('keeps a cleared request in view while its agent change is undecided, and hides it once decided', () => {
  const board = answered();
  expect(hiddenMessages(board, cleared)).toEqual(new Set([result]));
  const decided = applyRequest(board, { id: 'keep', commands: [], resolve: { taskId: 'request', revision: board.revision, id: 'note', field: 'text', choice: 'keep', against: board.objects[0].versions.text } }, human.id);
  expect(hiddenMessages(decided, cleared)).toEqual(cleared);
});

it('shows a cleared request and its answer to someone who opens that request', () => {
  const board = answered();
  expect(hiddenMessages(board, cleared, 'request')).toEqual(new Set());
});
