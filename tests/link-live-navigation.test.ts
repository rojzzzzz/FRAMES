import { expect, it } from 'vitest';
import { quietsLiveViews } from '../src/client/link-live-navigation';

it('leaves one or two live views running while the board moves, and rests the pages of three or more', () => {
  expect([0, 1, 2].map(quietsLiveViews)).toEqual([false, false, false]);
  expect([3, 4, 8].map(quietsLiveViews)).toEqual([true, true, true]);
});
