import { expect, it } from 'vitest';
import { LIVE_DEFAULT, clampLiveSize, readLiveSize, writeLiveSize } from '../src/client/link-live-size';

const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data }; };

it('opens at 500 wide with a 236 tall embed under a 40 tall bar', () => {
  expect(LIVE_DEFAULT).toEqual({ width: 500, height: 236 });
});

it('keeps a size between the smallest and the largest a live card may take', () => {
  expect(clampLiveSize({ width: 100, height: 20 })).toEqual({ width: 320, height: 160 });
  expect(clampLiveSize({ width: 9000, height: 9000 })).toEqual({ width: 1600, height: 1200 });
  expect(clampLiveSize({ width: 640.4, height: 300.6 })).toEqual({ width: 640, height: 301 });
});

it('remembers the size per board and object, in this browser only', () => {
  const storage = memory();
  expect(readLiveSize(storage, 'board-1', 'object-1')).toEqual(LIVE_DEFAULT);
  writeLiveSize(storage, 'board-1', 'object-1', { width: 700, height: 400 });
  expect(readLiveSize(storage, 'board-1', 'object-1')).toEqual({ width: 700, height: 400 });
  expect(readLiveSize(storage, 'board-1', 'object-2')).toEqual(LIVE_DEFAULT);
  expect(readLiveSize(storage, 'board-2', 'object-1')).toEqual(LIVE_DEFAULT);
});

it.each(['', 'nope', '{"width":"a","height":1}', '[1,2]', 'null', '{"width":700}'])('falls back to the default size for the saved value %j', saved => {
  const storage = memory(); storage.setItem('frames-live-size:b:o', saved);
  expect(readLiveSize(storage, 'b', 'o')).toEqual(LIVE_DEFAULT);
});

it('opens at the default size when the browser refuses storage', () => {
  const refusing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
  expect(readLiveSize(refusing, 'b', 'o')).toEqual(LIVE_DEFAULT);
  expect(() => writeLiveSize(refusing, 'b', 'o', { width: 600, height: 300 })).not.toThrow();
});
