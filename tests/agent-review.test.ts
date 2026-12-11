import { expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { agentReviews, decide, reviewKey, objectReviews } from '../src/domain/agent-review';
import { must, object  } from './helpers';

const human = { id: 'host-1', name: 'Host', kind: 'human' as const };
const agent = { id: 'agent-1', name: 'Claude', kind: 'agent' as const };

/** A note the agent read at revision 1, a human then retitled, and a late agent write proposing other text. */
function conflicted(): Board {
  let board = createBoard('Conflicts', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  const note = must(board.objects[0], 'board.objects[0]');
  board = applyRequest(board, { id: 'human-edit', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Human title', expected: note.versions.text, incarnation: note.incarnation }] }, human.id);
  return applyRequest(board, { id: 'late-agent', taskId: 'task-1', commands: [] }, agent.id, undefined, {
    basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Human title', proposed: 'Agent title', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
}

it('records keeping the current value on the originating task without changing the object', () => {
  const board = conflicted();
  const request = decide(board, must(agentReviews(board)[0], 'agentReviews(board)[0]'), 'keep', 'keep');
  expect(request).toEqual({ id: 'keep', commands: [], resolve: { taskId: 'task-1', revision: 3, id: 'note', field: 'text', against: 2, choice: 'keep' } });
  const kept = applyRequest(board, request, human.id);
  expect(must(kept.objects[0], 'kept.objects[0]').content.text).toBe('Human title');
  expect(kept.history.at(-1)).toMatchObject({ actorId: human.id, effects: [], resolution: { taskId: 'task-1', revision: 3, id: 'note', field: 'text', choice: 'keep', against: 2 } });
  expect(parseBoard(serializeBoard(kept))).toEqual(kept);
});

const conflictResolution = (choice: 'keep' | 'apply', against = 2) => ({ taskId: 'task-1', revision: 3, id: 'note', field: 'text', choice, against });
const applyText = (value: string, expected = 2) => ({ type: 'set' as const, objectId: 'note', field: 'text' as const, value, expected, incarnation: 1 });

it('applies the agent proposal as the collaborator’s own attributed change', () => {
  const board = conflicted();
  const request = decide(board, must(agentReviews(board)[0], 'agentReviews(board)[0]'), 'apply', 'apply');
  expect(request.commands).toEqual([applyText('Agent title')]);
  const applied = applyRequest(board, request, human.id);
  expect(must(applied.objects[0], 'applied.objects[0]').content.text).toBe('Agent title');
  expect(applied.history.at(-1)).toMatchObject({ actorId: human.id, resolution: { choice: 'apply' }, effects: [{ target: 'field', after: { value: 'Agent title' } }] });
});

it('asks to choose again when the field changed after the collaborator compared it', () => {
  const board = applyRequest(conflicted(), { id: 'again', commands: [applyText('Newest title')] }, human.id);
  expect(() => decide(board, must(agentReviews(conflicted())[0], 'agentReviews(conflicted())[0]'), 'keep', 'keep')).toThrow('changed again');
  expect(() => applyRequest(board, { id: 'keep', commands: [], resolve: conflictResolution('keep') }, human.id)).toThrow('changed again');
  const kept = applyRequest(board, decide(board, must(agentReviews(board)[0], 'agentReviews(board)[0]'), 'keep', 'keep'), human.id);
  expect(must(kept.objects[0], 'kept.objects[0]').content.text).toBe('Newest title');
});

it('accepts one decision per conflict, from a collaborator, carrying only the proposed value', () => {
  const board = conflicted();
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: conflictResolution('keep') }, human.id);
  expect(() => applyRequest(kept, { id: 'apply', commands: [applyText('Agent title')], resolve: conflictResolution('apply') }, human.id)).toThrow('already decided');
  expect(() => applyRequest(board, { id: 'tampered', commands: [applyText('Something else')], resolve: conflictResolution('apply') }, human.id)).toThrow('proposed value');
  expect(() => applyRequest(board, { id: 'by-agent', commands: [], resolve: conflictResolution('keep') }, agent.id)).toThrow('Invalid decision');
  expect(() => applyRequest(board, { id: 'unknown', commands: [], resolve: { ...conflictResolution('keep'), field: 'geometry' } }, human.id)).toThrow('not waiting');
});

it('rejects a saved decision that names no conflict', () => {
  const kept = applyRequest(conflicted(), { id: 'keep', commands: [], resolve: conflictResolution('keep') }, human.id);
  const tampered = JSON.parse(serializeBoard(kept));
  tampered.history.at(-1).resolution.field = 'geometry';
  expect(() => parseBoard(JSON.stringify(tampered))).toThrow('Invalid decision');
});

it('lists a task’s conflicts against the latest board, with each saved decision', () => {
  const board = applyRequest(conflicted(), { id: 'again', commands: [applyText('Newest title')] }, human.id);
  expect(agentReviews(board).filter(review => review.sourceTaskId === 'other-task')).toEqual([]);
  expect(agentReviews(board).filter(review => review.sourceTaskId === 'task-1')).toMatchObject([{ revision: 3, id: 'note', field: 'text', objectId: 'note', current: 'Newest title', proposed: 'Agent title', against: 4, applicable: true, reason: 'changed' }]);
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: conflictResolution('keep', 4) }, human.id);
  expect(agentReviews(kept).filter(review => review.sourceTaskId === 'task-1')[0]).toMatchObject({ decision: { choice: 'keep', by: human.id, at: kept.updatedAt } });
});

it('offers only keeping the current board when the proposal cannot be applied', () => {
  const board = conflicted(), note = must(board.objects[0], 'board.objects[0]');
  const removed = applyRequest(board, { id: 'remove', commands: [{ type: 'delete', objectId: 'note', expected: note.revision, incarnation: note.incarnation }] }, human.id);
  const [review] = agentReviews(removed);
  expect(review).toMatchObject({ objectId: undefined, current: null, applicable: false });
  expect(() => decide(removed, must(review, 'review'), 'apply', 'apply')).toThrow('together');
  expect(decide(removed, must(review, 'review'), 'keep', 'keep').commands).toEqual([]);
});

it('points each object with an undecided change to the agent task that holds it', () => {
  let board = conflicted();
  expect(agentReviews(board).filter(review => !review.decision && review.link)).toHaveLength(0); // The task is not in a discussion, so nobody can open it.
  board = applyRequest(board, { id: 'other', commands: [{ type: 'create', object: object('origin') }, { type: 'discuss', discussion: { id: 'talk', objectId: 'origin', message: { id: 'task-1', text: 'Tidy up', mentions: [] } } }] }, human.id);
  expect(agentReviews(board).find(review => review.id === 'note' && !review.decision)?.link).toEqual({ objectId: 'origin', requestId: 'task-1' });
  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: conflictResolution('keep') }, human.id);
  expect(agentReviews(kept).filter(review => !review.decision && review.link)).toHaveLength(0);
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
  expect(must(board.objects[0], 'board.objects[0]').content.text).toBe('Agent title');
  expect(agentReviews(board).filter(review => review.sourceTaskId === 'task-1')).toMatchObject([
    { id: 'note', field: 'text', applied: { before: object('note').content.text, after: 'Agent title' }, applicable: true },
  ]);
  expect(agentReviews(board).find(review => review.id === 'note' && !review.decision)?.link).toEqual({ objectId: 'note', requestId: 'task-1' });

  const kept = applyRequest(board, { id: 'keep', commands: [], resolve: { ...conflictResolution('keep', 2), revision: 2 } }, human.id);
  expect(must(kept.objects[0], 'kept.objects[0]').content.text).toBe('Agent title');
  expect(agentReviews(kept).filter(review => !review.decision && review.link)).toHaveLength(0);
});

it('restores previous text while preserving later geometry, and rejects restoration over later text', () => {
  const board = rewritten();
  const resolution = { id: 'restore', commands: [applyText(object('note').content.text as string)],
    resolve: { ...conflictResolution('keep', 2), choice: 'restore' as const, revision: 2 } };
  const moved = applyRequest(board, { id: 'move', commands: [{ type: 'set', objectId: 'note', field: 'geometry', value: { x: 300 }, expected: 1, incarnation: 1 }] }, human.id);
  const restored = parseBoard(serializeBoard(applyRequest(moved, resolution, human.id)));
  expect(must(restored.objects[0], 'restored.objects[0]').content.text).toBe(object('note').content.text);
  expect(must(restored.objects[0], 'restored.objects[0]').geometry.x).toBe(300);
  expect(agentReviews(restored).filter(review => !review.decision && review.link)).toHaveLength(0);

  const edited = applyRequest(board, { id: 'edit', commands: [applyText('Later text')] }, human.id);
  expect(agentReviews(edited).filter(review => review.sourceTaskId === 'task-1')[0]).toMatchObject({ applicable: false });
  expect(() => applyRequest(edited, { ...resolution, resolve: { ...resolution.resolve, against: 3 }, commands: [applyText(object('note').content.text as string, 3)] }, human.id)).toThrow();
  expect(must(edited.objects[0], 'edited.objects[0]').content.text).toBe('Later text');
});

it('reviews agent-created notes only after a human edits them, and skips unchanged text and geometry', () => {
  let board = createBoard('Reviews', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, agent.id);
  board = applyRequest(board, { id: 'rewrite', commands: [applyText('Agent title', 1)] }, agent.id);
  expect(agentReviews(board).filter(review => !review.decision && review.link)).toHaveLength(0);
  board = applyRequest(board, { id: 'human-edit', commands: [applyText('Human title')] }, human.id);
  board = applyRequest(board, { id: 'move', commands: [
    { type: 'set', objectId: 'note', field: 'geometry', value: { x: 300, width: 400 }, expected: 1, incarnation: 1 },
    applyText('Human title', 3),
  ] }, agent.id);
  expect(agentReviews(board).filter(review => !review.decision && review.link)).toHaveLength(0);
  board = applyRequest(board, { id: 'rewrite-again', commands: [applyText('Rewritten title', 4)] }, agent.id);
  expect(agentReviews(board).find(review => review.id === 'note' && !review.decision)?.link).toEqual({ objectId: 'note', requestId: 'rewrite-again' });
  const restored = applyRequest(board, { id: 'restore', commands: [applyText('Human title', 5)],
    resolve: { taskId: 'rewrite-again', revision: 5, id: 'note', field: 'text', choice: 'restore', against: 5 } }, human.id);
  expect(must(restored.objects[0], 'restored.objects[0]').content.text).toBe('Human title');
  expect(agentReviews(restored).filter(review => !review.decision && review.link)).toHaveLength(0);
});

it('builds and persists a decision for an agent rewrite outside a saved request', () => {
  let board = createBoard('Reviews', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  board = applyRequest(board, { id: 'rewrite', taskId: 'unsaved-task', commands: [
    { type: 'set', objectId: 'note', field: 'text', value: 'Agent text', expected: 1, incarnation: 1 },
  ] }, agent.id);
  const [review] = agentReviews(board);
  expect(review).toMatchObject({ taskId: 'unsaved-task', revision: 2, id: 'note', field: 'text', against: 2,
    actorId: 'agent-1', entryId: 'rewrite', link: { objectId: 'note', requestId: 'rewrite' } });
  const request = decide(board, must(review, 'review'), 'restore', 'restore');
  expect(request).toEqual({ id: 'restore', commands: [
    { type: 'set', objectId: 'note', field: 'text', value: object('note').content.text, expected: 2, incarnation: 1 },
  ], resolve: { taskId: 'unsaved-task', revision: 2, id: 'note', field: 'text', against: 2, choice: 'restore' } });
  const restored = parseBoard(serializeBoard(applyRequest(board, request, human.id)));
  expect(must(restored.objects[0], 'restored.objects[0]').content.text).toBe(object('note').content.text);
  expect(must(agentReviews(restored)[0], 'agentReviews(restored)[0]').decision).toMatchObject({ choice: 'restore', by: 'host-1' });
});

it('builds connector decisions from the saved proposal and rejects extra writes on the host', () => {
  let board = createBoard('Connector reviews', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [
    { type: 'create', object: object('left') }, { type: 'create', object: object('right') },
    { type: 'connect', connection: { id: 'line', ends: { source: { objectId: 'left', handle: 'right' }, target: { objectId: 'right', handle: 'left' } }, label: 'Human label', style: { stroke: '#000000', arrow: 'end' } } },
  ] }, human.id);
  board = applyRequest(board, { id: 'late', taskId: 'external-task', commands: [] }, agent.id, undefined, {
    basedOn: 0, conflicts: [{ id: 'line', field: 'label', basedOn: 0, changedAt: 1, current: 'Human label', proposed: 'Agent label', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
  const [review] = agentReviews(board);
  const tamperedView = { ...must(review, 'review'), proposed: 'Tampered view' };
  const request = decide(board, tamperedView, 'apply', 'apply');
  expect(request).toEqual({ id: 'apply', commands: [
    { type: 'set-connection', connectionId: 'line', field: 'label', value: 'Agent label', expected: 1, incarnation: 1 },
  ], resolve: { taskId: 'external-task', revision: 2, id: 'line', field: 'label', against: 1, choice: 'apply' } });
  expect(() => applyRequest(board, { ...request, commands: [...request.commands, applyText('Extra write')] }, human.id)).toThrow('proposed value');
  const applied = parseBoard(serializeBoard(applyRequest(board, request, human.id)));
  expect(must(applied.connections[0], 'applied.connections[0]').label).toBe('Agent label');
  expect(() => decide(applied, must(review, 'review'), 'keep', 'again')).toThrow('already decided');
});

it('keeps separate review keys for successive changes to the same task and field, oldest first', () => {
  let board = rewritten();
  board = applyRequest(board, { id: 'rewrite-again', taskId: 'task-1', commands: [applyText('Second title')] }, agent.id);
  expect(agentReviews(board).map(({ revision, taskId, against }) => ({ revision, taskId, against }))).toEqual([
    { revision: 2, taskId: 'task-1', against: 3 }, { revision: 3, taskId: 'task-1', against: 3 },
  ]);
  const [first] = agentReviews(board);
  board = applyRequest(board, decide(board, must(first, 'first'), 'keep', 'keep-first'), human.id);
  expect(agentReviews(board).map(review => review.decision?.choice)).toEqual(['keep', undefined]);
  expect(must(agentReviews(board)[1], 'agentReviews(board)[1]').link).toEqual({ objectId: 'note', requestId: 'task-1' });
});

it('keeps review identity stable across later comparisons and distinguishes originating changes', () => {
  const [review] = agentReviews(conflicted());
  expect(reviewKey(must(review, 'review'))).toBe('3:note:text');
  const comparedAgain = { ...must(review, 'review'), against: 99 };
  expect(reviewKey(comparedAgain)).toBe('3:note:text');
  expect(reviewKey({ ...must(review, 'review'), revision: 4 })).toBe('4:note:text');
  expect(reviewKey({ ...must(review, 'review'), id: 'other' })).toBe('3:other:text');
  expect(reviewKey({ ...must(review, 'review'), field: 'geometry' })).toBe('3:note:geometry');
});

it('lists only standalone applied reviews for the object, oldest first including saved decisions', () => {
  let board = conflicted();
  board = applyRequest(board, { id: 'standalone', commands: [applyText('Standalone', 2)] }, agent.id);
  board = applyRequest(board, { id: 'other-object', commands: [{ type: 'create', object: object('other') }] }, human.id);
  board = applyRequest(board, { id: 'other-rewrite', commands: [{ type: 'set', objectId: 'other', field: 'text', value: 'Other rewrite', expected: 5, incarnation: 5 }] }, agent.id);
  board = applyRequest(board, { id: 'discussion', commands: [{ type: 'discuss', discussion: { id: 'talk', objectId: 'note', message: { id: 'request', text: 'Rewrite', mentions: [] } } }] }, human.id);
  board = applyRequest(board, { id: 'discussed-rewrite', taskId: 'request', commands: [applyText('Discussed', 4)] }, agent.id);
  board = applyRequest(board, { id: 'standalone-again', commands: [applyText('Standalone again', 8)] }, agent.id);
  const [first] = objectReviews(board, 'note');
  board = applyRequest(board, decide(board, must(first, 'first'), 'keep', 'keep-standalone'), human.id);
  expect(objectReviews(board, 'note').map(review => ({ key: reviewKey(review), choice: review.decision?.choice }))).toEqual([
    { key: '4:note:text', choice: 'keep' }, { key: '9:note:text', choice: undefined },
  ]);
  expect(objectReviews(board, 'other').map(reviewKey)).toEqual(['6:other:text']);
  expect(objectReviews(board, 'missing')).toEqual([]);
});
