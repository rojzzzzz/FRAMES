import { expect, it } from 'vitest';
import { applyRequest, createBoard, type NewObject, type StrokePoint } from '../src/domain/board';
import { areaOf, areaRegion, circledObjects, simplifyLoop } from '../src/domain/board-area';
import { object } from './helpers';

const actor = { id: 'owner', name: 'Owner', kind: 'human' as const };
const at = (id: string, x: number, y: number, width = 200, height = 100, extra: Partial<NewObject> = {}): NewObject =>
  ({ ...object(id), geometry: { x, y, width, height, rotation: 0 }, ...extra });
const boardOf = (...objects: NewObject[]) => applyRequest(createBoard('Areas', actor), { id: 'seed', commands: objects.map(item => ({ type: 'create' as const, object: item })) }, actor.id);
const rectangle = (left: number, top: number, right: number, bottom: number): StrokePoint[] => [[left, top], [right, top], [right, bottom], [left, bottom]];

it('catches the objects with most of their area inside the loop, in board order', () => {
  const board = boardOf(
    at('inside', 100, 100),
    at('mostly', 340, 100), // 160 of 200 units wide are inside
    at('barely', 440, 100), // 60 of 200
    at('outside', 900, 100),
    at('second', 100, 250),
  );
  expect(circledObjects(board, rectangle(50, 50, 500, 400))).toEqual(['inside', 'mostly', 'second']);
});

it('judges a pen drawing by its line, not the box around it', () => {
  const stroke = (id: string, points: StrokePoint[]) => at(id, 0, 0, 400, 400, { type: 'stroke', content: { text: '', points } });
  // A diagonal across its box, and a line along the box's right and bottom edges.
  const board = boardOf(stroke('diagonal', [[0, 0], [1, 1]]), stroke('edges', [[1, 0], [1, 1], [0, 1]]));
  // A narrow band along the diagonal holds little of the box but the whole line.
  expect(circledObjects(board, [[-20, -40], [440, 420], [420, 440], [-40, -20]])).toEqual(['diagonal']);
  // Most of the box, but neither of the far edges.
  expect(circledObjects(board, rectangle(-10, -10, 340, 340))).toEqual(['diagonal']);
});

it('follows rotation and the section an object sits in, and leaves groups to their members', () => {
  const board = boardOf(
    at('section', 1000, 0, 600, 600, { type: 'section', style: { fill: '#ffffff', stroke: '#70776e', color: '#16171a' } }),
    at('child', 40, 40, 200, 100, { parent: 'section' }),
    at('group', 0, 0, 300, 200, { type: 'group' }),
    at('member', 20, 20, 200, 100, { parent: 'group' }),
    // Lying flat it would stick out of the loop; turned upright it fits.
    { ...at('turned', 2000, 200, 400, 80), geometry: { x: 2000, y: 200, width: 400, height: 80, rotation: 90 } },
  );
  expect(circledObjects(board, rectangle(1030, 30, 1260, 150))).toEqual(['child']);
  expect(circledObjects(board, rectangle(-10, -10, 330, 230))).toEqual(['member']);
  expect(circledObjects(board, rectangle(2150, 30, 2250, 450))).toEqual(['turned']);
});

it('keeps a loop small to store: whole units, corners kept, straight runs dropped', () => {
  // A square drawn with a sample every unit.
  const side = (from: StrokePoint, to: StrokePoint) => Array.from({ length: 100 }, (_, i): StrokePoint => [from[0] + (to[0] - from[0]) * i / 100 + 0.2, from[1] + (to[1] - from[1]) * i / 100 + 0.2]);
  const square = [...side([0, 0], [100, 0]), ...side([100, 0], [100, 100]), ...side([100, 100], [0, 100]), ...side([0, 100], [0, 0])];
  expect(simplifyLoop(square)).toEqual([[0, 0], [100, 0], [100, 100], [0, 100], [0, 1]]);
});

it('never stores more than 64 points, and stays close to what was drawn', () => {
  const circle = Array.from({ length: 4000 }, (_, i): StrokePoint => [5000 + 3000 * Math.cos(i / 4000 * 2 * Math.PI), 3000 * Math.sin(i / 4000 * 2 * Math.PI)]);
  const stored = simplifyLoop(circle);
  expect(stored.length).toBeLessThanOrEqual(64);
  expect(stored.length).toBeGreaterThan(16);
  for (const [x, y] of stored) expect(Math.abs(Math.hypot(x - 5000, y) - 3000)).toBeLessThan(2);
  expect(simplifyLoop([[2e7, 0], [-2e7, 5], [0, 100]])).toEqual([[1e7, 0], [-1e7, 5], [0, 100]]);
});

it('frames the loop and the whole of each listed object that reaches into it', () => {
  const board = boardOf(at('edge', 80, 100), at('far', 5000, 5000));
  const points = rectangle(100, 90, 400, 300);
  // 40 units around a box from the object's left edge to the loop's far corner; the object that moved away is left out.
  expect(areaRegion(board, { points, objectIds: ['edge', 'far', 'removed'] })).toEqual({ x: 40, y: 50, width: 400, height: 290 });
  expect(areaRegion(board, { points, objectIds: [] })).toEqual({ x: 60, y: 50, width: 380, height: 290 });
});

it('makes the area a released loop attaches: the loop as it is saved, and what that caught', () => {
  const board = boardOf(at('inside', 100, 100), at('outside', 900, 100));
  // A loop as a pointer draws it, a point for every unit along its way.
  const drawn: StrokePoint[] = [...Array.from({ length: 500 }, (_, i): StrokePoint => [i, 0]), ...Array.from({ length: 400 }, (_, i): StrokePoint => [500, i]),
    ...Array.from({ length: 500 }, (_, i): StrokePoint => [500 - i, 400]), ...Array.from({ length: 400 }, (_, i): StrokePoint => [0, 400 - i])];
  const area = areaOf(board, drawn);
  expect(area?.objectIds).toEqual(['inside']);
  expect(area?.points.length).toBeLessThanOrEqual(8);
  expect(areaOf(board, rectangle(600, 600, 700, 700))).toBeUndefined();
});

it('attaches nothing for a loop too small to keep its shape once saved', () => {
  const dot = at('dot', 0, 0, 80, 80, { type: 'stroke', content: { text: '', points: [[0.5, 0.5], [0.5, 0.5]] } });
  // It holds the dot, but simplified it would be a line, which no message may carry.
  expect(circledObjects(boardOf(dot), rectangle(39.6, 39.6, 40.4, 40.4))).toEqual(['dot']);
  expect(areaOf(boardOf(dot), rectangle(39.6, 39.6, 40.4, 40.4))).toBeUndefined();
});
