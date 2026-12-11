import { expect, it } from 'vitest';
import { applyRequest, createBoard, parseBoard, serializeBoard } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const section = () => applyRequest(createBoard('Plan', actor), { id: 'create', commands: [{ type: 'create', object: object('area', 'section') }] }, actor.id);
const fade = (value: unknown) => applyRequest(section(), { id: 'fade', commands: [{ type: 'set', objectId: 'area', field: 'style', value: { fillTransparency: value }, expected: 1, incarnation: 1 }] }, actor.id);

it('saves how see-through an object fill is, from 0 to 100 percent, through a reopen', () => {
  const board = parseBoard(serializeBoard(fade(70)));
  expect(must(board.objects[0], 'board.objects[0]').style).toMatchObject({ fill: '#f6e8a6', fillTransparency: 70 });
  expect(must(fade(0).objects[0], 'fade(0).objects[0]').style.fillTransparency).toBe(0);
  expect(must(fade(100).objects[0], 'fade(100).objects[0]').style.fillTransparency).toBe(100);
});
it('refuses transparency outside 0 to 100 whole percent', () => {
  for (const bad of [-1, 101, 12.5, '50']) expect(() => fade(bad)).toThrow('style');
});
