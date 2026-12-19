import { expect, test } from 'vitest';
import { placeBar } from '../src/client/bar-place';

const view = { left: 0, top: 0, right: 1000, bottom: 700 };
const bar = { width: 350, height: 66 };
/** An unselected 276 × 190 note at (45, 300): its top-left button centred on the corner. */
const note = { top: 300, bottom: 490, buttonLeft: 32, buttonTop: 287 };

test('the bar opens above the object, its left edge on the button and a 22 px gap over the object', () => {
  expect(placeBar({ view, minTop: 60, bar, ...note })).toEqual({ left: 32, top: 300 - 22 - 66, below: false });
});

test('a selected object’s button sits further out, and the bar clears it by 9 px', () => {
  expect(placeBar({ view, minTop: 60, bar, ...note, buttonLeft: 10, buttonTop: 265 })).toEqual({ left: 10, top: 265 - 9 - 66, below: false });
});

test('the bar stays 8 px inside the left and right edges', () => {
  expect(placeBar({ view, minTop: 60, bar, ...note, buttonLeft: -40 }).left).toBe(8);
  expect(placeBar({ view, minTop: 60, bar, ...note, buttonLeft: 900 }).left).toBe(1000 - 8 - 350);
});

test('a bar wider than a narrow screen starts at the left margin', () => {
  expect(placeBar({ view: { left: 0, top: 0, right: 300, bottom: 600 }, minTop: 60, bar, ...note }).left).toBe(8);
});

test('under the top bar there is no room above, so the bar opens below the object', () => {
  expect(placeBar({ view, minTop: 60, bar, top: 90, bottom: 280, buttonLeft: 32, buttonTop: 77 })).toEqual({ left: 32, top: 280 + 22, below: true });
});

test('with no room above or below, the bar sits just under the top bar over the object', () => {
  expect(placeBar({ view, minTop: 60, bar, top: 90, bottom: 690, buttonLeft: 32, buttonTop: 77 })).toEqual({ left: 32, top: 68, below: false });
});

test('an object scrolled above the view gets its bar at the top of the view', () => {
  expect(placeBar({ view, minTop: 60, bar, top: -400, bottom: -200, buttonLeft: 32, buttonTop: -413 }).top).toBe(68);
});
