import { expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board, type Command } from '../src/domain/board';
import { object } from './helpers';

const human = { id: 'human', name: 'Host', kind: 'human' as const };
const agent = { id: 'agent', name: 'Planner', kind: 'agent' as const };

function setup() {
  let board = createBoard('Board', human);
  board.participants[agent.id] = agent;
  let index = 0;
  const change = (commands: Command[], taskId?: string) => {
    board = applyRequest(board, { id: `change-${++index}`, commands, taskId }, taskId ? agent.id : human.id);
  };
  const edit = (id: string, value: string, taskId?: string) => {
    const item = board.objects.find(o => o.id === id)!;
    change([{ type: 'set', objectId: id, field: 'text', value, expected: item.versions.text, incarnation: item.incarnation }], taskId);
  };
  const undo = (taskId: string, id = 'undo') => {
    const request = { id, commands: [], undoTask: taskId };
    board = applyRequest(parseBoard(serializeBoard(board)), request, human.id);
    return board;
  };
  return { change, edit, undo, board: (): Board => board };
}
const create = (id: string): Command => ({ type: 'create', object: object(id) });

it('compensates one saved task across its calls and keeps later human and agent writes', () => {
  const { change, edit, undo } = setup();
  change([create('safe'), create('human-note'), create('other-agent')]);
  edit('safe', 'First', 'task');
  change([create('output')], 'task');
  edit('safe', 'Second', 'task');
  edit('human-note', 'Agent text', 'task');
  edit('other-agent', 'Agent draft', 'task');
  edit('human-note', 'Human text');
  edit('other-agent', 'Another result', 'another-task');
  const result = undo('task');
  expect(result.objects.map(o => [o.id, o.content.text])).toEqual([
    ['safe', object('safe').content.text], ['human-note', 'Human text'], ['other-agent', 'Another result'],
  ]);
  expect(result.history.at(-1)).toMatchObject({
    actorId: human.id,
    taskUndo: { taskId: 'task', unresolved: [{ id: 'other-agent', field: 'text' }, { id: 'human-note', field: 'text' }] },
  });
  expect(undo('task')).toEqual(result);
  expect(undo('task', 'another-undo')).toEqual(result);
});

it('retains a group and a shape referenced by later children and connectors', () => {
  const { change, undo } = setup();
  change([create('anchor')]);
  change([
    { type: 'create', object: object('group', 'group') },
    { type: 'create', object: { ...object('shape', 'shape'), parent: 'group' } },
    create('discard'),
  ], 'diagram');
  change([
    { type: 'create', object: { ...object('child'), parent: 'group' } },
    { type: 'connect', connection: { id: 'human-edge', ends: { source: { objectId: 'anchor', handle: 'right' }, target: { objectId: 'shape', handle: 'left' } }, label: '', style: { stroke: '#454545', arrow: 'end' } } },
  ]);
  const result = undo('diagram');
  expect(result.order).toEqual(['anchor', 'group', 'shape', 'child']);
  expect(result.connections.map(c => c.id)).toEqual(['human-edge']);
  expect(result.history.at(-1)?.taskUndo?.unresolved).toEqual([{ id: 'shape', field: 'object' }, { id: 'group', field: 'object' }]);
});

it('restores an agent deletion but preserves a later delete and restore of another target', () => {
  const { board, change, edit, undo } = setup();
  change([create('first'), create('second'), create('third')]);
  edit('first', 'Agent text', 'task');
  const remove = (id: string, taskId?: string) => {
    const item = board().objects.find(o => o.id === id)!;
    change([{ type: 'delete', objectId: id, expected: item.revision, incarnation: item.incarnation }], taskId);
  };
  remove('second', 'task');
  remove('first', 'overlap');
  const restored = undo('overlap', 'undo-overlap');
  expect(restored.objects.find(o => o.id === 'first')?.content.text).toBe('Agent text');
  change([create('later')]);
  const result = undo('task');
  expect(result.order).toEqual(['first', 'second', 'third', 'later']);
  expect(result.objects.find(o => o.id === 'first')?.content.text).toBe('Agent text');
  expect(result.history.at(-1)?.taskUndo?.unresolved).toEqual([{ id: 'first', field: 'text' }]);
});

it('keeps shared image bytes registered when a task’s Markdown and image cards disappear', () => {
  const { change, undo } = setup();
  const markdown = 'a'.repeat(64), image = 'b'.repeat(64);
  const picture = (id: string): Command => ({ type: 'create', object: { ...object(id, 'image'), content: { text: '', assetId: image } } });
  change([
    { type: 'asset', asset: { id: markdown, mediaType: 'text/markdown', size: 40, name: 'report.md' } },
    { type: 'asset', asset: { id: image, mediaType: 'image/png', size: 20, name: 'plot.png' } },
    { type: 'create', object: { ...object('report', 'document'), content: { text: '', assetId: markdown, images: { 'plot.png': image } } } },
    picture('task-image'),
  ], 'report-task');
  change([picture('shared-image')]);
  const result = undo('report-task');
  expect(result.objects.map(o => o.id)).toEqual(['shared-image']);
  expect(result.assets[image].name).toBe('plot.png');
  expect(result.history.at(-1)?.taskUndo?.unresolved).toEqual([]);
});

it('keeps the later geometry in its current coordinate frame when the task reparented the object', () => {
  const { board, change, undo } = setup();
  change([{ type: 'create', object: object('group', 'group') }, create('note')]);
  change([
    { type: 'set', objectId: 'note', field: 'parent', value: 'group', expected: 1, incarnation: 1 },
    { type: 'set', objectId: 'note', field: 'geometry', value: { x: 5 }, expected: 1, incarnation: 1 },
  ], 'grouping');
  change([{ type: 'set', objectId: 'note', field: 'geometry', value: { x: 50 }, expected: board().revision, incarnation: 1 }]);
  const result = undo('grouping');
  expect(result.objects.find(o => o.id === 'note')).toMatchObject({ parent: 'group', geometry: { x: 50 } });
});

it('keeps a later image mapping and reverses other effects when undo would restore an HTML attachment', () => {
  const { change, edit, undo } = setup();
  const html = 'a'.repeat(64), markdown = 'b'.repeat(64), image = 'c'.repeat(64);
  change([
    { type: 'asset', asset: { id: html, mediaType: 'text/html', size: 20, name: 'app.html' } },
    { type: 'asset', asset: { id: markdown, mediaType: 'text/markdown', size: 40, name: 'report.md' } },
    { type: 'asset', asset: { id: image, mediaType: 'image/png', size: 20, name: 'plot.png' } },
    { type: 'create', object: { ...object('card', 'document'), content: { text: '', assetId: html, images: {} } } },
    create('safe'),
  ]);
  change([
    { type: 'set', objectId: 'card', field: 'assetId', value: markdown, expected: 1, incarnation: 1 },
    { type: 'set', objectId: 'card', field: 'images', value: {}, expected: 1, incarnation: 1 },
  ], 'replace');
  edit('safe', 'Agent text', 'replace');
  change([{ type: 'set', objectId: 'card', field: 'images', value: { 'plot.png': image }, expected: 2, incarnation: 1 }]);
  const result = undo('replace');
  expect(result.objects.find(o => o.id === 'card')?.content).toMatchObject({ assetId: markdown, images: { 'plot.png': image } });
  expect(result.objects.find(o => o.id === 'safe')?.content.text).toBe(object('safe').content.text);
});

it('preserves a subsequent equal-value layer write and rejects ordinary reversal of the task receipt', () => {
  const { change, undo } = setup();
  change([create('a'), create('b')]);
  change([{ type: 'order', order: ['b', 'a'], expected: 1 }], 'layers');
  change([{ type: 'order', order: ['b', 'a'], expected: 2 }]);
  const result = undo('layers');
  expect(result.order).toEqual(['b', 'a']);
  expect(result.history.at(-1)?.taskUndo?.unresolved).toEqual([{ id: 'board', field: 'order' }]);
  expect(() => applyRequest(result, { id: 'ordinary-undo', commands: [], revert: result.revision }, human.id)).toThrow('cannot be undone');
  const tampered = JSON.parse(serializeBoard(result));
  tampered.history.at(-1).taskUndo.unresolved = null;
  expect(() => parseBoard(JSON.stringify(tampered))).toThrow('Invalid agent task undo history');
});

it('keeps a task-created object that someone later moved between layers', () => {
  const { change, undo } = setup();
  change([create('background')]);
  change([create('output')], 'create');
  change([{ type: 'order', order: ['output', 'background'], expected: 2 }]);
  const result = undo('create');
  expect(result.order).toEqual(['output', 'background']);
  expect(result.history.at(-1)?.taskUndo?.unresolved).toEqual([{ id: 'output', field: 'object' }]);
});
