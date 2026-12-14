import { expect, it } from 'vitest';
import { applyRequest, createBoard } from '../src/domain/board';
import { regionAround, regionOf, regionQuery } from '../src/domain/board-region';
import { object } from './helpers';

const actor = { id: 'owner', name: 'Owner', kind: 'human' as const };
const at = (id: string, type: Parameters<typeof object>[1], x: number, y: number, extra: object = {}) =>
  ({ ...object(id, type), geometry: { x, y, width: 200, height: 100, rotation: 0 }, ...extra });
const board = applyRequest(createBoard('Regions', actor), { id: 'seed', commands: [
  { type: 'create', object: { ...at('flow', 'section', 1000, 1000), geometry: { x: 1000, y: 1000, width: 600, height: 400, rotation: 0 }, style: { fill: '#ffffff', stroke: '#70776e', color: '#16171a', textSize: 20 } } },
  { type: 'create', object: at('inside', 'shape', 40, 40, { parent: 'flow' }) },
  { type: 'create', object: at('left', 'shape', 0, 0) },
  { type: 'create', object: at('middle', 'shape', 300, 0) },
  { type: 'create', object: at('right', 'shape', 600, 200) },
  { type: 'create', object: at('alone', 'note', 3000, 0) },
  { type: 'connect', connection: { id: 'first', ends: { source: { objectId: 'left', handle: 'right' }, target: { objectId: 'middle', handle: 'left' } }, label: '', style: { stroke: '#70776e', arrow: 'end' } } },
  { type: 'connect', connection: { id: 'second', ends: { source: { objectId: 'right', handle: 'left' }, target: { objectId: 'middle', handle: 'right' } }, label: '', style: { stroke: '#70776e', arrow: 'end' } } },
] }, actor.id);

it('frames every shape the connectors join, either way, with 40 units around them', () => {
  // left (0,0) to right (800,300), plus the margin.
  const joined = { x: -40, y: -40, width: 880, height: 380 };
  expect(regionAround(board, 'left')).toEqual(joined);
  expect(regionAround(board, 'right')).toEqual(joined);
  expect(regionAround(board, 'second')).toEqual(joined);
});

it('frames a lone object by itself', () => {
  expect(regionAround(board, 'alone')).toEqual({ x: 2960, y: -40, width: 280, height: 180 });
});

it('frames a shape in a section with the section and its title above it', () => {
  // A 20-unit title takes 40 units above the section: ceil(20 x 1.3) + 14.
  const section = { x: 960, y: 920, width: 680, height: 520 };
  expect(regionAround(board, 'inside')).toEqual(section);
  expect(regionAround(board, 'flow')).toEqual(section);
});

it('finds nothing for an unknown ID', () => {
  expect(regionAround(board, 'absent')).toBeUndefined();
});

it('reads back the region a canvas address asks for, and ignores malformed ones', () => {
  expect(regionOf(regionQuery({ x: -40.5, y: 20, width: 300, height: 200 }))).toEqual({ x: -40.5, y: 20, width: 300, height: 200 });
  for (const search of ['', '?region=1,2,3', '?region=1,2,0,4', '?region=a,2,3,4']) expect(regionOf(search)).toBeUndefined();
});
