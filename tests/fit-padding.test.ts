import { expect, it } from 'vitest';
import { fitPadding } from '../src/client/fit-padding';

it('keeps the margin it was given on every side when nothing floats over the bottom of the view', () => {
  expect(fitPadding({ width: 1000, height: 800 }, 0.1, [])).toEqual({ top: '80px', right: '100px', bottom: '80px', left: '100px' });
});

it('leaves room under the board for a toolbar that floats over the bottom, so what is at the bottom can be reached', () => {
  // A toolbar whose top edge is 690 px down a window 800 px tall covers 110 px; 16 px more keeps it clear of the edge.
  expect(fitPadding({ width: 390, height: 800 }, 0.08, [690])).toEqual({ top: '64px', right: '31px', bottom: '126px', left: '31px' });
});

it('clears the highest of several floating bars and ignores one that is not over the bottom half', () => {
  expect(fitPadding({ width: 1000, height: 800 }, 0.1, [740, 700, 100]).bottom).toBe('116px');
});

it('does not take less than the margin when the bar is small', () => {
  expect(fitPadding({ width: 1000, height: 1000 }, 0.14, [940]).bottom).toBe('140px');
});
