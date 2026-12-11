import { expect, it } from 'vitest';
import { HistoryModel } from './models/history-model';

it('compensates a task across revisions while preserving a later human field and its clock', () => {
  const model = new HistoryModel();
  model.create('human', 'note');
  model.write('agent', 'note', 'text', 'Agent', 'task');
  model.write('agent', 'note', 'x', 30, 'task');
  model.write('human', 'note', 'text', 'Human');
  expect(model.undoTask('task')).toEqual(['note:text']);
  expect(model.objects.get('note')).toEqual({
    incarnation: 1, revision: 5, text: 'Human', x: 0, clocks: { text: 4, x: 5 },
  });
  expect(model.revision).toBe(5);
});

it('never erases an equal-value human write, including work on a task-created object', () => {
  const model = new HistoryModel();
  model.create('agent', 'note', 'task');
  model.write('agent', 'note', 'text', 'Agent', 'task');
  model.write('agent', 'note', 'x', 20, 'task');
  model.write('human', 'note', 'text', 'Agent');
  expect(model.undoTask('task')).toEqual(['note:text', 'note']);
  expect(model.objects.get('note')?.text).toBe('Agent');
  expect(model.objects.get('note')?.clocks.text).toBe(4);
});

it('retains task-created objects edited later, and restores task-deleted objects with fresh clocks', () => {
  const model = new HistoryModel();
  model.create('agent', 'created', 'task');
  model.write('human', 'created', 'text', 'Keep me');
  model.create('human', 'deleted');
  model.remove('agent', 'deleted', 'task');
  expect(model.tombstones.get('deleted')).toBe(4);
  expect(model.undoTask('task')).toEqual(['created']);
  expect(model.objects.get('created')?.text).toBe('Keep me');
  expect(model.objects.get('deleted')).toEqual({
    incarnation: 3, revision: 5, text: 'Original', x: 0, clocks: { text: 5, x: 5 },
  });
  expect(model.tombstones.has('deleted')).toBe(false);
});

it('undo and redo advance clocks without resurrecting a removed identity for creation', () => {
  const model = new HistoryModel();
  model.create('human', 'note');
  model.remove('human', 'note');
  expect(model.revert('human', 2)).toBe(true);
  expect(model.objects.get('note')?.clocks).toEqual({ text: 3, x: 3 });
  expect(model.revert('human', 3)).toBe(true);
  expect(model.tombstones.get('note')).toBe(4);
  expect(() => model.create('human', 'note')).toThrow('Used identity');
});

it('walks back repeated task writes, but leaves another task and removed objects alone', () => {
  const model = new HistoryModel();
  model.create('human', 'note');
  model.write('agent', 'note', 'text', 'First', 'task');
  model.write('agent', 'note', 'text', 'Second', 'task');
  model.write('agent', 'note', 'x', 42, 'other-task');
  model.conflict('agent', 'task');
  expect(model.undoTask('task')).toEqual([]);
  expect(model.objects.get('note')).toMatchObject({ text: 'Original', x: 42, clocks: { text: 6, x: 4 } });
  model.write('agent', 'note', 'text', 'Third', 'removed-task');
  model.remove('human', 'note');
  expect(model.undoTask('removed-task')).toEqual(['note:text']);
  expect(model.objects.has('note')).toBe(false);
  expect(model.tombstones.get('note')).toBe(8);
});

it('removes a task-created object after compensating its own writes, retaining its tombstone', () => {
  const model = new HistoryModel();
  model.create('agent', 'note', 'task');
  model.write('agent', 'note', 'text', 'First', 'task');
  model.write('agent', 'note', 'x', 42, 'task');
  expect(model.undoTask('task')).toEqual([]);
  expect(model.objects.has('note')).toBe(false);
  expect(model.tombstones.get('note')).toBe(4);
});
