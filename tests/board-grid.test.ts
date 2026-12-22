import { expect, it } from 'vitest';
import { gridPlacement } from '../src/client/board-grid';

it('draws a 20 px board cell at the zoom, with a dot 1.25 px across', () => {
  expect(gridPlacement([0, 0, 1], 20, 1.25)).toMatchObject({ tile: 20, radius: 0.625 });
  expect(gridPlacement([0, 0, 0.5], 20, 1.25)).toMatchObject({ tile: 10, radius: 0.3125 });
  expect(gridPlacement([0, 0, 2.5], 20, 1.25)).toMatchObject({ tile: 50, radius: 1.5625 });
});

it('puts the dots half a cell from the board origin, as the canvas library did, and moves them with the board', () => {
  expect(gridPlacement([0, 0, 1], 20, 1.25)).toMatchObject({ x: 10, y: 10 });
  expect(gridPlacement([3, 0, 1], 20, 1.25)).toMatchObject({ x: 13, y: 10 });
  expect(gridPlacement([0, -4, 1], 20, 1.25)).toMatchObject({ x: 10, y: 6 });
});

it('shifts by the part of a pan that is not a whole cell, so a pan of whole cells changes nothing', () => {
  const at = (x: number) => gridPlacement([x, 0, 1], 20, 1.25).x;
  expect(at(60)).toBe(at(0));
  expect(at(-140)).toBe(at(0));
  expect(at(65)).toBe(at(5));
});

it('keeps the shift inside one cell, however far the board is panned either way', () => {
  for (const pan of [-100000.3, -21, -20, -0.01, 0, 0.01, 19.99, 20, 123456.7]) {
    const { x, y, tile } = gridPlacement([pan, pan * 1.5, 0.37], 20, 1.25);
    expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(tile);
    expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThan(tile);
  }
});

it('scales the shift with the zoom: half a cell is half a cell at any zoom', () => {
  expect(gridPlacement([0, 0, 0.4], 20, 1.25)).toMatchObject({ tile: 8, x: 4, y: 4 });
});
