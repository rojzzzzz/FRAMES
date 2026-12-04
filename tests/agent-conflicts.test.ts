import { expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { compare, pendingReviews, taskConflicts } from '../src/client/agent-conflicts';
import { object } from './helpers';

const human = { id: 'host-1', name: 'Host', kind: 'human' as const };
const agent = { id: 'agent-1', name: 'Claude', kind: 'agent' as const };

/** A note the agent read at revision 1, a human then retitled, and a late agent write proposing other text. */
function conflicted(): Board {
  let board = createBoard('Conflicts', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  const note = board.objects[0];
  board = applyRequest(board, { id: 'human-edit', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Human title', expected: note.versions.text, incarnation: note.incarnation }] }, human.id);
  return applyRequest(board, { id: 'late-agent', taskId: 'task-1', commands: [] }, agent.id, undefined, {
    basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Human title', proposed: 'Agent title', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
}

it('records keeping the current value on the originating task without changing the object', () => {
  const board = conflicted();
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: { taskId: 'task-1', revision: 3, id: 'note', field: 'text', choice: 'keep', against: 2 } }, human.id);
  expect(kept.objects[0].content.text).toBe('Human title');
  expect(kept.history.at(-1)).toMatchObject({ actorId: human.id, effects: [], resolution: { taskId: 'task-1', revision: 3, id: 'note', field: 'text', choice: 'keep', against: 2 } });
  expect(parseBoard(serializeBoard(kept))).toEqual(kept);
});

const decide = (choice: 'keep' | 'apply', against = 2) => ({ taskId: 'task-1', revision: 3, id: 'note', field: 'text', choice, against });
const applyText = (value: string, expected = 2) => ({ type: 'set' as const, objectId: 'note', field: 'text' as const, value, expected, incarnation: 1 });

it('applies the agent proposal as the collaborator’s own attributed change', () => {
  const applied = applyRequest(conflicted(), { id: 'apply', commands: [applyText('Agent title')], resolve: decide('apply') }, human.id);
  expect(applied.objects[0].content.text).toBe('Agent title');
  expect(applied.history.at(-1)).toMatchObject({ actorId: human.id, resolution: { choice: 'apply' }, effects: [{ target: 'field', after: { value: 'Agent title' } }] });
});

it('asks to choose again when the field changed after the collaborator compared it', () => {
  const board = applyRequest(conflicted(), { id: 'again', commands: [applyText('Newest title')] }, human.id);
  expect(() => applyRequest(board, { id: 'keep', commands: [], resolve: decide('keep') }, human.id)).toThrow('changed again');
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: decide('keep', board.revision) }, human.id);
  expect(kept.objects[0].content.text).toBe('Newest title');
});

it('accepts one decision per conflict, from a collaborator, carrying only the proposed value', () => {
  const board = conflicted();
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: decide('keep') }, human.id);
  expect(() => applyRequest(kept, { id: 'apply', commands: [applyText('Agent title')], resolve: decide('apply') }, human.id)).toThrow('already decided');
  expect(() => applyRequest(board, { id: 'tampered', commands: [applyText('Something else')], resolve: decide('apply') }, human.id)).toThrow('proposed value');
  expect(() => applyRequest(board, { id: 'by-agent', commands: [], resolve: decide('keep') }, agent.id)).toThrow('Invalid decision');
  expect(() => applyRequest(board, { id: 'unknown', commands: [], resolve: { ...decide('keep'), field: 'geometry' } }, human.id)).toThrow('not waiting');
});

it('rejects a saved decision that names no conflict', () => {
  const kept = applyRequest(conflicted(), { id: 'keep', commands: [], resolve: decide('keep') }, human.id);
  const tampered = JSON.parse(serializeBoard(kept));
  tampered.history.at(-1).resolution.field = 'geometry';
  expect(() => parseBoard(JSON.stringify(tampered))).toThrow('Invalid decision');
});

it('lists a task’s conflicts against the latest board, with each saved decision', () => {
  const board = applyRequest(conflicted(), { id: 'again', commands: [applyText('Newest title')] }, human.id);
  expect(taskConflicts(board, 'other-task')).toEqual([]);
  expect(taskConflicts(board, 'task-1')).toEqual([{ revision: 3, id: 'note', field: 'text', objectId: 'note', current: 'Newest title', proposed: 'Agent title', against: 4, applicable: true, reason: 'changed' }]);
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: decide('keep', 4) }, human.id);
  expect(taskConflicts(kept, 'task-1')[0]).toMatchObject({ decision: { choice: 'keep', by: human.id, at: kept.updatedAt } });
});

it('offers only keeping the current board when the proposal cannot be applied', () => {
  const board = conflicted(), note = board.objects[0];
  const removed = applyRequest(board, { id: 'remove', commands: [{ type: 'delete', objectId: 'note', expected: note.revision, incarnation: note.incarnation }] }, human.id);
  expect(taskConflicts(removed, 'task-1')[0]).toMatchObject({ objectId: undefined, current: null, applicable: false });
});

it('marks the words each side changes, and shows a partial geometry proposal against the same fields', () => {
  expect(compare('text', 'Ship to 40 partners by March 14', 'Ship to 25 partners by March 7')).toEqual({
    current: [{ text: 'Ship to ' }, { text: '40', changed: true }, { text: ' partners by March ' }, { text: '14', changed: true }],
    proposed: [{ text: 'Ship to ' }, { text: '25', changed: true }, { text: ' partners by March ' }, { text: '7', changed: true }],
  });
  expect(compare('text', 'Timeline', 'Agent timeline').proposed).toEqual([{ text: 'Agent timeline', changed: true }]);
  const geometry = compare('geometry', { x: 320, y: 200, width: 280, height: 160, rotation: 0 }, { y: 240, width: 360 });
  expect(geometry.current.map(p => p.text).join('')).toBe('y 200  w 280');
  expect(geometry.proposed.filter(p => p.changed).map(p => p.text)).toEqual(['240', '360']);
});

it('points each object with an undecided change to the agent task that holds it', () => {
  let board = conflicted();
  expect(pendingReviews(board).size).toBe(0); // The task is not in a discussion, so nobody can open it.
  board = applyRequest(board, { id: 'other', commands: [{ type: 'create', object: object('origin') }, { type: 'discuss', discussion: { id: 'talk', objectId: 'origin', message: { id: 'task-1', text: 'Tidy up', mentions: [] } } }] }, human.id);
  expect(pendingReviews(board).get('note')).toEqual({ objectId: 'origin', requestId: 'task-1' });
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: decide('keep') }, human.id);
  expect(pendingReviews(kept).size).toBe(0);
});

it('shows fractional geometry changes in the conflict comparison', () => {
  expect(compare('geometry', { x: 320.1 }, { x: 320.4 })).toEqual({
    current: [{ text: 'x ' }, { text: '320.1', changed: true }],
    proposed: [{ text: 'x ' }, { text: '320.4', changed: true }],
  });
});

function rewritten() {
  let board = createBoard('Reviews', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [
    { type: 'create', object: object('note') },
    { type: 'discuss', discussion: { id: 'talk', objectId: 'note', message: { id: 'task-1', text: 'Rewrite this', mentions: [] } } },
  ] }, human.id);
  return applyRequest(board, { id: 'rewrite', taskId: 'task-1', commands: [applyText('Agent title', 1)] }, agent.id);
}

it('offers a persisted before and after review of a successful agent rewrite', () => {
  const board = parseBoard(serializeBoard(rewritten()));
  expect(board.objects[0].content.text).toBe('Agent title');
  expect(taskConflicts(board, 'task-1')).toMatchObject([
    { id: 'note', field: 'text', applied: { before: object('note').content.text, after: 'Agent title' }, applicable: true },
  ]);
  expect(pendingReviews(board).get('note')).toEqual({ objectId: 'note', requestId: 'task-1' });

  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: { ...decide('keep', 2), revision: 2 } }, human.id);
  expect(kept.objects[0].content.text).toBe('Agent title');
  expect(pendingReviews(kept).size).toBe(0);
});

it('restores previous text while preserving later geometry, and rejects restoration over later text', () => {
  const board = rewritten();
  const resolution = { id: 'restore', commands: [applyText(object('note').content.text as string)],
    resolve: { ...decide('keep', 2), choice: 'restore' as const, revision: 2 } };
  const moved = applyRequest(board, { id: 'move', commands: [{ type: 'set', objectId: 'note', field: 'geometry', value: { x: 300 }, expected: 1, incarnation: 1 }] }, human.id);
  const restored = parseBoard(serializeBoard(applyRequest(moved, resolution, human.id)));
  expect(restored.objects[0].content.text).toBe(object('note').content.text);
  expect(restored.objects[0].geometry.x).toBe(300);
  expect(pendingReviews(restored).size).toBe(0);

  const edited = applyRequest(board, { id: 'edit', commands: [applyText('Later text')] }, human.id);
  expect(taskConflicts(edited, 'task-1')[0]).toMatchObject({ applicable: false });
  expect(() => applyRequest(edited, { ...resolution, resolve: { ...resolution.resolve, against: 3 }, commands: [applyText(object('note').content.text as string, 3)] }, human.id)).toThrow();
  expect(edited.objects[0].content.text).toBe('Later text');
});

it('reviews agent-created notes only after a human edits them, and skips unchanged text and geometry', () => {
  let board = createBoard('Reviews', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, agent.id);
  board = applyRequest(board, { id: 'rewrite', commands: [applyText('Agent title', 1)] }, agent.id);
  expect(pendingReviews(board).size).toBe(0);
  board = applyRequest(board, { id: 'human-edit', commands: [applyText('Human title')] }, human.id);
  board = applyRequest(board, { id: 'move', commands: [
    { type: 'set', objectId: 'note', field: 'geometry', value: { x: 300, width: 400 }, expected: 1, incarnation: 1 },
    applyText('Human title', 3),
  ] }, agent.id);
  expect(pendingReviews(board).size).toBe(0);
  board = applyRequest(board, { id: 'rewrite-again', commands: [applyText('Rewritten title', 4)] }, agent.id);
  expect(pendingReviews(board).get('note')).toEqual({ objectId: 'note', requestId: 'rewrite-again' });
  const restored = applyRequest(board, { id: 'restore', commands: [applyText('Human title', 5)],
    resolve: { taskId: 'rewrite-again', revision: 5, id: 'note', field: 'text', choice: 'restore', against: 5 } }, human.id);
  expect(restored.objects[0].content.text).toBe('Human title');
  expect(pendingReviews(restored).size).toBe(0);
});
