import { expect, it } from 'vitest';
import { testWorkers } from './test-workers';

const GiB = 1024 ** 3;

it('gives each test worker 2 GiB of memory, so a machine short of it runs fewer files at once', () => {
  // 12 logical processors and 9.86 GiB: the PC whose full runs timed out with 11 workers.
  expect(testWorkers(12, 9.86 * GiB)).toBe(4);
  expect(testWorkers(8, 7.8 * GiB)).toBe(3);
});

it('keeps Vitest\'s own count, one less than the processors, where memory is plentiful', () => {
  // GitHub's Windows runner: 4 processors, 16 GiB.
  expect(testWorkers(4, 16 * GiB)).toBe(3);
  expect(testWorkers(16, 64 * GiB)).toBe(15);
});

it('always runs at least one worker', () => {
  expect(testWorkers(1, 16 * GiB)).toBe(1);
  expect(testWorkers(12, 1 * GiB)).toBe(1);
});
