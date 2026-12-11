import { expect, it } from 'vitest';
import { resizeGeometry, snapPosition } from '../src/client/geometry';

it('snaps board positions to 20 px, including negative coordinates and container offsets', () => {
  expect(snapPosition({ x: 113, y: -34 })).toEqual({ x: 120, y: -40 });
  expect(snapPosition({ x: 113, y: 74 }, { x: 7, y: 9 })).toEqual({ x: 113, y: 71 });
});

it('snaps resize dimensions in local axes and keeps the opposite corner fixed', () => {
  const start = { x: 100, y: 80, width: 240, height: 180, rotation: 0 };
  expect(resizeGeometry(start, 33, 27, 1, 1, true)).toEqual({ ...start, width: 280, height: 200 });
  expect(resizeGeometry(start, -33, -27, -1, -1, true)).toEqual({ ...start, x: 60, y: 60, width: 280, height: 200 });
  expect(resizeGeometry({ ...start, rotation: 90 }, -27, 33, 1, 1, true)).toEqual({ x: 70, y: 90, width: 280, height: 200, rotation: 90 });
  expect(resizeGeometry(start, -99999, -99999, 1, 1, true)).toMatchObject({ width: 64, height: 48 });
  expect(resizeGeometry(start, 33, 27, 1, 1)).toMatchObject({ width: 273, height: 207 });
});
