import { expect, it } from 'vitest';
import { boardSpan } from '../src/client/link-pan-layers';

it('lays the box across the board and 500 px past its cards on every side, so a cloud or shadow that overhangs a card is inside it', () => {
  expect(boardSpan({ x: 100, y: -200, width: 6000, height: 4000 })).toEqual({
    '--board-span-x': '-400px', '--board-span-y': '-700px', '--board-span-width': '7000px', '--board-span-height': '5000px',
  });
});

it('rounds out to whole pixels so the box never ends short of a card', () => {
  expect(boardSpan({ x: 0.4, y: 10.6, width: 100.2, height: 50.5 })).toEqual({
    '--board-span-x': '-500px', '--board-span-y': '-490px', '--board-span-width': '1101px', '--board-span-height': '1052px',
  });
});

it('sets exactly the four properties the stylesheet reads', () => {
  expect(Object.keys(boardSpan({ x: 0, y: 0, width: 1, height: 1 })).sort()).toEqual(['--board-span-height', '--board-span-width', '--board-span-x', '--board-span-y']);
});
