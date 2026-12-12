import { expect, it } from 'vitest';
import fc from 'fast-check';
import { applyRequest, BoardError, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { object } from './helpers';
import { HistoryModel } from './models/history-model';

const human = { id: 'human', name: 'Human', kind: 'human' as const };
const agent = { id: 'agent', name: 'Agent', kind: 'agent' as const };
function fresh() {
  const board = createBoard('History', human);
  board.participants[agent.id] = agent;
  return board;
}
function view(board: Board) {
  return {
    revision: board.revision, tombstones: new Map(Object.entries(board.tombstones)),
    objects: new Map(board.objects.map(item => [item.id, {
      incarnation: item.incarnation, revision: item.revision, text: item.content.text, x: item.geometry.x,
      clocks: { text: item.versions.text, x: item.versions.geometry },
    }])),
  };
}
const step = fc.record({
  kind: fc.constantFrom('create', 'write', 'delete', 'undo', 'conflict', 'reopen'),
  actor: fc.constantFrom('human', 'agent'), id: fc.constantFrom('a', 'b', 'c'),
  field: fc.constantFrom('text' as const, 'x' as const), value: fc.integer({ min: 0, max: 3 }), stale: fc.boolean(),
  pick: fc.nat({ max: 60 }),
});

it('matches the independent revision model after every command in random interleavings', () => {
  fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 60 }), steps => {
    let board = fresh();
    const model = new HistoryModel();
    steps.forEach((step, index) => {
      const requestId = `r-${index}`, item = model.objects.get(step.id);
      const commit = (commands: Command[]) => {
        board = applyRequest(board, { id: requestId, commands, taskId: 'task' }, step.actor);
      };
      const task = step.actor === 'agent' ? 'task' : undefined;
      switch (step.kind) {
        case 'create':
          if (item || model.tombstones.has(step.id)) break;
          commit([{ type: 'create', object: { ...object(step.id), content: { text: 'Original' }, geometry: { ...object(step.id).geometry, x: 0 } } }]);
          model.create(step.actor, step.id, task); break;
        case 'write': {
          if (!item) break;
          const value = step.field === 'text' ? `Value ${step.value}` : step.value;
          const command: Command = { type: 'set', objectId: step.id, field: step.field === 'x' ? 'geometry' : 'text',
            value: step.field === 'x' ? { x: value } : value, incarnation: item.incarnation - (step.stale && step.pick % 2 ? 1 : 0),
            expected: item.clocks[step.field] - (step.stale ? 1 : 0) };
          if (step.stale) expect(() => commit([command])).toThrow(BoardError);
          else { commit([command]); model.write(step.actor, step.id, step.field, value, task); }
          break;
        }
        case 'delete':
          if (!item) break;
          commit([{ type: 'delete', objectId: step.id, expected: item.revision, incarnation: item.incarnation }]);
          model.remove(step.actor, step.id, task); break;
        case 'undo': {
          if (!model.revision) break;
          const target = step.stale ? model.revision : 1 + step.pick % model.revision, accepted = model.revert(step.actor, target);
          const undo = () => applyRequest(board, { id: requestId, commands: [], revert: target, expectedRevision: board.revision }, step.actor);
          if (accepted) board = undo(); else expect(undo).toThrow(BoardError);
          break;
        }
        case 'conflict':
          board = applyRequest(board, { id: requestId, commands: [], taskId: 'task' }, agent.id, undefined, {
            basedOn: 0, conflicts: [{ id: step.id, field: 'text', basedOn: 0, changedAt: board.revision,
              current: 'Retained', proposed: 'Rejected', reason: 'changed' }], agentReceipt: { fingerprint: requestId, result: {} },
          });
          model.conflict(agent.id, 'task'); break;
        case 'reopen': {
          const reopened = parseBoard(serializeBoard(board));
          expect(reopened.history).toEqual(board.history);
          board = reopened; break;
        }
      }
      expect(view(board)).toEqual({ revision: model.revision, objects: model.objects, tombstones: model.tombstones });
    });
  }), { numRuns: 300, seed: 20261211 });
});

it('keeps revision undo only: later human text blocks reversing an earlier task geometry change (task undo is intentionally absent)', () => {
  let board = fresh();
  const model = new HistoryModel();
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  model.create(human.id, 'note');
  board = applyRequest(board, { id: 'task', taskId: 'task', commands: [
    { type: 'set', objectId: 'note', field: 'geometry', value: { x: 30 }, expected: 1, incarnation: 1 },
  ] }, agent.id);
  model.write(agent.id, 'note', 'x', 30, 'task');
  board = applyRequest(board, { id: 'human', commands: [
    { type: 'set', objectId: 'note', field: 'text', value: 'Human', expected: 1, incarnation: 1 },
  ] }, human.id);
  model.write(human.id, 'note', 'text', 'Human');
  expect(model.undoTask('task')).toEqual([]);
  expect(model.objects.get('note')).toMatchObject({ text: 'Human', x: 0, clocks: { text: 3, x: 4 } });
  expect(() => applyRequest(board, { id: 'undo-task', commands: [], revert: 2, expectedRevision: 3 }, agent.id))
    .toThrow('The board changed since this action. Undo is unavailable.');
  expect(board.objects[0]?.content.text).toBe('Human');
  expect(board.objects[0]?.geometry.x).toBe(30);
});

it('agrees with task compensation when the task is a single latest field write', () => {
  fc.assert(fc.property(fc.string({ maxLength: 40 }), fc.integer({ min: -100, max: 100 }), (text, x) => {
    let board = fresh();
    const model = new HistoryModel();
    board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: {
      ...object('note'), content: { text: 'Original' }, geometry: { ...object('note').geometry, x: 0 },
    } }] }, human.id);
    model.create(human.id, 'note');
    for (const field of ['text', 'x'] as const) {
      const item = model.objects.get('note')!;
      const revision = board.revision + 1;
      board = applyRequest(board, { id: `write-${revision}`, taskId: `task-${field}`, commands: [{
        type: 'set', objectId: 'note', field: field === 'x' ? 'geometry' : 'text', expected: item.clocks[field],
        incarnation: item.incarnation, value: field === 'x' ? { x } : text,
      }] }, agent.id);
      model.write(agent.id, 'note', field, field === 'x' ? x : text, `task-${field}`);
      board = applyRequest(board, { id: `undo-${revision}`, commands: [], revert: revision }, agent.id);
      expect(model.undoTask(`task-${field}`)).toEqual([]);
      expect(view(board)).toEqual({ revision: model.revision, objects: model.objects, tombstones: model.tombstones });
    }
  }), { numRuns: 100, seed: 20 });
});

it('keeps revision undo only: reverting the last task revision leaves its earlier writes (task undo is intentionally absent)', () => {
  let board = fresh();
  const model = new HistoryModel();
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }] }, human.id);
  model.create(human.id, 'note');
  for (const [index, text] of ['First', 'Second'].entries()) {
    board = applyRequest(board, { id: `task-${index}`, taskId: 'task', commands: [{
      type: 'set', objectId: 'note', field: 'text', value: text, expected: index + 1, incarnation: 1,
    }] }, agent.id);
    model.write(agent.id, 'note', 'text', text, 'task');
  }
  expect(model.undoTask('task')).toEqual([]);
  expect(model.objects.get('note')?.text).toBe('Original');
  board = applyRequest(board, { id: 'undo', commands: [], revert: 3 }, agent.id);
  expect(board.objects[0]?.content.text).toBe('First');
});
