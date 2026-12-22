import { expect, it } from 'vitest';
import { liveViewShowing, quietsLiveViews } from '../src/client/link-live-navigation';

it('leaves one or two live views running while the board moves, and rests the pages of three or more', () => {
  expect([0, 1, 2].map(quietsLiveViews)).toEqual([false, false, false]);
  expect([3, 4, 8].map(quietsLiveViews)).toEqual([true, true, true]);
});

it('counts a live view as showing while the board moves when it is on screen and not resting, or is the page in use', () => {
  expect(liveViewShowing({ onScreen: 0, resting: false, inUse: 0 })).toBe(false);
  expect(liveViewShowing({ onScreen: 1, resting: false, inUse: 0 })).toBe(true);
  expect(liveViewShowing({ onScreen: 2, resting: false, inUse: 0 })).toBe(true);
  expect(liveViewShowing({ onScreen: 3, resting: true, inUse: 0 })).toBe(false);
  expect(liveViewShowing({ onScreen: 3, resting: true, inUse: 1 })).toBe(true);
});
