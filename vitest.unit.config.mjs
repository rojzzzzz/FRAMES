import { defineConfig } from 'vitest/config';

// Pure domain behavior only: no host, browser, build output, or global setup.
export default defineConfig({
  test: {
    include: [
      'tests/board.test.ts',
      'tests/agent-task.test.ts',
      'tests/agent-review.test.ts',
      'tests/agent-mentions.test.ts',
      'tests/participants.test.ts',
      'tests/object-defaults.test.ts',
      'tests/image-placement.test.ts',
    ],
    maxWorkers: 1,
    pool: 'threads',
    isolate: false,
  },
});
