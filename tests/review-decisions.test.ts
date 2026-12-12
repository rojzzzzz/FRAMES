import { expect, it } from 'vitest';
import { agentReviews, checkResolution, checkSavedResolution, decide, needsTextReview, type ReviewKey } from '../src/domain/agent-review';
import { applyRequest, parseBoard, setLocal, type AgentConflict, type Board, type Command } from '../src/domain/board';
import { create, diagram, later, room, save } from './board-fixtures';
import { must, object } from './helpers';

function propose(base: Board, conflicts: Partial<AgentConflict>[]): Board {
  return applyRequest(base, { id: 'propose', taskId: 'task', commands: [] }, 'bot', later, {
    basedOn: 0, agentReceipt: { fingerprint: 'request', result: {} },
    conflicts: conflicts.map(patch => ({
      id: 'b', field: 'text', basedOn: 0, changedAt: 1, reason: 'changed', current: 'old', proposed: 'New', ...patch,
    })),
  });
}
const review = (board: Board) => must(agentReviews(board)[0], 'pending review');
const edit = (objectId: string, value: string, expected = 1): Command =>
  ({ type: 'set', objectId, field: 'text', value, expected, incarnation: 1 });
const waiting = 'This agent change is not waiting for a decision.';
const invalid = 'Invalid decision on an agent change.';

it('resolves whole objects, connectors, layer order, removed targets and unknown fields independently', () => {
  const base = save(diagram(), [{ type: 'disconnect', connectionId: 'ab', incarnation: 1, expected: 1 }]);
  const board = propose(base, [
    { id: 'room', field: 'order' }, { id: 'a', field: 'object' }, { id: 'bc', field: 'connector' },
    { id: 'bc', field: 'label' }, { id: 'ab', field: 'label', reason: 'removed' },
    { id: 'missing', field: 'label' }, { id: 'bc', field: 'unknown' }, { id: 'room', field: 'text' }, { id: 'wrong', field: 'order' },
  ]);
  expect(agentReviews(board).map(r => [r.objectId, r.against, r.current, r.applicable])).toEqual([
    [undefined, 1, ['a', 'b', 'c'], false], ['a', 1, base.objects[0], false], [undefined, 1, base.connections[0], false],
    [undefined, 1, 'bc', true], [undefined, 2, null, false], [undefined, 0, null, false],
    [undefined, 0, null, false], [undefined, 0, null, false], [undefined, 0, null, false],
  ]);
});

it('offers only live single-field proposals, with an existing registered file for a document source', () => {
  const asset = { id: 'a'.repeat(64), mediaType: 'text/markdown', size: 0, name: 'source.md' };
  const base = save(room(), [{ type: 'asset', asset }, create({ ...object('b', 'document'), content: { text: '', assetId: asset.id, images: {} } })]);
  const board = propose(base, [
    { field: 'assetId', proposed: asset.id }, { field: 'assetId', proposed: 'missing' }, { field: 'assetId', proposed: [asset.id] },
    { field: 'text', reason: 'incarnation' }, { field: 'name', requiresBatch: true }, { field: 'text' },
  ]);
  expect(agentReviews(board).map(r => r.applicable)).toEqual([true, false, false, false, false, true]);
});

it('keeps decisions on different objects and fields independent within a single proposal', () => {
  const board = propose(diagram(), [{ id: 'a', proposed: 'First' }, { field: 'name' }, {}]);
  const selected = must(agentReviews(board)[2], 'last proposal');
  const saved = applyRequest(board, decide(board, selected, 'apply', 'accept'), 'guest');
  expect(saved.objects[1]?.content.text).toBe('New');
  expect(agentReviews(saved).map(r => r.decision?.choice)).toEqual([undefined, undefined, 'apply']);
  expect(agentReviews(propose(diagram(), [{ id: 'bc', field: 'label' }]))[0]?.current).toBe('bc');
});

it('validates decision identities, choices, and nonnegative integer revisions before checking their origin', () => {
  const board = propose(diagram(), [{}]);
  const request = decide(board, review(board), 'keep', 'choose');
  for (const patch of [
    { taskId: '' }, { id: 'bad id' }, { field: null }, { choice: 'discard' }, { revision: -1 }, { revision: 1.5 },
    { against: -1 }, { against: 1.5 },
  ]) {
    expect(() => applyRequest(board, { ...request, resolve: { ...request.resolve, ...patch } as never }, 'host')).toThrow(invalid);
  }
  expect(() => applyRequest(board, { ...request, resolve: null as never }, 'host')).toThrow(invalid);
  expect(() => applyRequest(board, request, 'bot')).toThrow(invalid);
  expect(() => checkResolution(board, request, 'bot')).toThrow(invalid);
  const missing = propose(diagram(), [{ id: 'missing', reason: 'removed' }]);
  expect(applyRequest(missing, decide(missing, review(missing), 'keep', 'keep'), 'host').history.at(-1)?.resolution?.against).toBe(0);
});

it('rejects decisions for the wrong request, target, field or kind of change', () => {
  const conflict = propose(diagram(), [{}]);
  const applied = save(diagram(), [edit('b', 'Bot text')], 'bot');
  for (const board of [conflict, applied]) {
    const key = review(board);
    for (const patch of [{ taskId: 'other' }, { id: 'a' }, { field: 'name' }, { revision: 0 }]) {
      expect(() => decide(board, { ...key, ...patch }, 'keep', 'choice')).toThrow(waiting);
    }
  }
  expect(() => decide(conflict, review(conflict), 'restore', 'bad')).toThrow(waiting);
  expect(() => decide(applied, review(applied), 'apply', 'bad')).toThrow(waiting);
  const nonReview: ReviewKey = { taskId: 'save-1', id: 'a', revision: 1, field: 'text', against: 1 };
  expect(() => decide(diagram(), nonReview, 'keep', 'bad')).toThrow(waiting);
});

it('rejects extra, missing, redirected or altered commands on a collaborator decision', () => {
  const board = propose(diagram(), [{}]), key = review(board);
  const keep = decide(board, key, 'keep', 'keep'), apply = decide(board, key, 'apply', 'accept');
  const reason = 'A decision applies only the agent’s proposed value.';
  expect(() => applyRequest(board, { ...keep, commands: [edit('b', 'New')] }, 'guest')).toThrow(reason);
  for (const commands of [
    [], [edit('a', 'New')], [{ ...edit('b', 'New'), field: 'name' } as Command],
    [{ type: 'set-connection', connectionId: 'b', field: 'text', value: 'New' } as never],
    [edit('b', 'different')], [edit('b', 'New'), edit('a', 'Other')],
  ]) expect(() => applyRequest(board, { ...apply, commands }, 'host')).toThrow(reason);
  const applied = save(diagram(), [edit('b', 'Bot text')], 'bot');
  const restore = decide(applied, review(applied), 'restore', 'back');
  expect(() => applyRequest(applied, { ...restore, commands: [edit('b', 'Fake', 2)] }, 'host')).toThrow('A decision restores only the previous text.');
  const newer = save(applied, [edit('b', 'Human', 2)]);
  expect(() => decide(newer, review(newer), 'restore', 'back')).toThrow('The text has newer changes and cannot be restored.');
});

it('rejects a duplicate, non-human, malformed or self-referential saved decision', () => {
  const board = propose(diagram(), [{}]);
  const saved = applyRequest(board, decide(board, review(board), 'keep', 'choose'), 'guest');
  const entry = must(saved.history.at(-1), 'decision');
  const open = (patch: object) => parseBoard(JSON.stringify({ ...saved, history: [...board.history, { ...entry, ...patch }] }));
  expect(() => open({ actorId: 'bot' })).toThrow(invalid);
  expect(() => open({ resolution: { ...entry.resolution, against: -1 } })).toThrow(invalid);
  expect(() => open({ resolution: { ...entry.resolution, revision: 3 } })).toThrow(invalid);
  expect(() => checkSavedResolution(saved, { ...entry, revision: 2 })).toThrow(invalid);
  const again = { ...entry, id: 'again', revision: 4 };
  expect(() => parseBoard(JSON.stringify({ ...saved, history: [...saved.history, again], revision: 4 }))).toThrow(invalid);
  // Only an earlier agent edit can be reviewed. An entry cannot review itself.
  const applied = save(diagram(), [edit('b', 'New')], 'bot');
  const prior = must(applied.history.at(-1), 'agent edit');
  const future = { ...prior, id: 'future', revision: 4 };
  expect(() => parseBoard(JSON.stringify({ ...saved, revision: 4, history: [...board.history,
    { ...entry, resolution: { ...entry.resolution, taskId: 'future', revision: 4 } }, future] }))).toThrow(invalid);
});

it('withdraws object navigation and restoration when the comparison belongs to a different incarnation', () => {
  const applied = save(diagram(), [edit('b', 'Agent')], 'bot');
  must(applied.objects[1], 'object').incarnation = 2;
  expect(review(applied)).toMatchObject({ objectId: undefined, applicable: false });
  expect(review(applied)).not.toHaveProperty('link');
});

it('identifies human work on this object incarnation, including a previous edit before more agent changes', () => {
  const base = save(room(), [create(object('a')), create(object('b'))], 'bot');
  const item = must(base.objects[1], 'b'), updated = setLocal(item, 'text', 'New');
  const check = (board: Board, original = item) => needsTextReview(board, 'bot', original, updated, 'text');
  expect(check(base)).toBe(false);
  expect(check(save(base, [edit('b', 'By agent')], 'bot'))).toBe(false);
  expect(check(save(base, [{ type: 'delete', objectId: 'b', expected: 1, incarnation: 1 }]))).toBe(false);
  const human = save(base, [edit('a', 'Other')]);
  expect(check(human)).toBe(false);
  const touched = save(base, [edit('b', 'By human'), edit('a', 'Other')]);
  expect(check(touched)).toBe(true);
  expect(check(touched, { ...item, incarnation: 2 })).toBe(false);
  expect(check(base, { ...item, provenance: { ...item.provenance, updatedBy: 'guest' } })).toBe(true);
  const missing = { ...item, provenance: { ...item.provenance, createdBy: 'missing', updatedBy: 'missing' } };
  expect(check(base, missing)).toBe(false);
  expect(needsTextReview(base, 'bot', { ...item, provenance: { ...item.provenance, createdBy: 'host' } }, updated, 'geometry')).toBe(false);
});
