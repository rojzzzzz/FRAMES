import { availableParallelism, totalmem } from 'node:os';
import { defineConfig } from 'vitest/config';
import { testWorkers } from './tests/test-workers.ts';
export default defineConfig({
  test: {
    testTimeout: 20000,
    maxWorkers: testWorkers(availableParallelism(), totalmem()),
    // A poll waits for a condition, so its limit only stops a hang. The default 1 s also failed steps that were merely late on a busy PC.
    expect: { poll: { timeout: 10_000 } },
    globalSetup: ['tests/global-setup.ts'],
    projects: [
      { extends: true, test: { name: 'together', include: ['tests/*.test.ts'], exclude: ['tests/package-contents.test.ts'] } },
      // `npm pack` is 5 s of disk and compression on an idle PC and ran past 20 s beside other files, so it runs after them.
      { extends: true, test: { name: 'alone', include: ['tests/package-contents.test.ts'], sequence: { groupOrder: 1 } } },
    ],
  },
});
