import { expect, it } from 'vitest';
import { GRID_MARGIN, gridPlacement } from '../src/client/board-grid';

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

/** How far a distance is from a whole number of cells. */
const whole = (distance: number, tile: number) => { const rest = ((distance % tile) + tile) % tile; return Math.min(rest, tile - rest); };

it('moves a box that reaches 100 px past the canvas by less than a cell, so the dots stay on the board whatever the zoom and pan', () => {
  expect(GRID_MARGIN).toBe(100);
  for (const zoom of [0.1, 0.37, 1, 2.5]) for (const pan of [-5000.5, -33, 0, 7.25, 1234.5]) {
    const { tile, x, boxX, boxY, y } = gridPlacement([pan, pan / 3, zoom], 20, 1.25);
    expect(boxX).toBeGreaterThanOrEqual(0); expect(boxX).toBeLessThan(tile);
    // The box's own left edge is 100 px before the canvas, and its dots repeat from that edge: its first dot must fall where the board's dots do.
    expect(whole(boxX - GRID_MARGIN - x, tile)).toBeCloseTo(0, 6);
    expect(whole(boxY - GRID_MARGIN - y, tile)).toBeCloseTo(0, 6);
    expect(boxX).toBeLessThanOrEqual(GRID_MARGIN); // so the box still starts before the canvas
  }
});
