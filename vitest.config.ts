import { availableParallelism, totalmem } from 'node:os';
import { defineConfig } from 'vitest/config';
import { testWorkers } from './tests/test-workers';
export default defineConfig({
  test: {
    include: ['tests/*.test.ts'],
    testTimeout: 20000,
    maxWorkers: testWorkers(availableParallelism(), totalmem()),
    // A poll waits for a condition, so its limit only stops a hang. The default 1 s also failed steps that were merely late on a busy PC.
    expect: { poll: { timeout: 10_000 } },
    globalSetup: ['tests/global-setup.ts'],
  },
});
