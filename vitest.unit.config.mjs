import { defineConfig } from 'vitest/config';

// Pure domain behavior only: no host, browser, build output, or global setup.
export default defineConfig({
  test: {
    include: [
      'tests/board.test.ts',
      'tests/board-undo.test.ts',
      'tests/board-draft.test.ts',
      'tests/board-model.test.ts',
      'tests/board-inputs.test.ts',
      'tests/board-assets.test.ts',
      'tests/board-messages.test.ts',
      'tests/board-area.test.ts',
      'tests/board-commands.test.ts',
      'tests/board-file.test.ts',
      'tests/board-update.test.ts',
      'tests/board-history.test.ts',
      'tests/stacking-history.test.ts',
      'tests/diagram.test.ts',
      'tests/transparency.test.ts',
      'tests/board-boundaries.test.ts',
      'tests/change-types.test.ts',
      'tests/host-adoption.test.ts',
      'tests/agent-task.test.ts',
      'tests/agent-review.test.ts',
      'tests/review-decisions.test.ts',
      'tests/agent-mentions.test.ts',
      'tests/participants.test.ts',
      'tests/icon-assignment.test.ts',
      'tests/object-defaults.test.ts',
      'tests/image-placement.test.ts',
      'tests/markdown-images.test.ts',
    ],
    maxWorkers: 1,
    pool: 'threads',
    isolate: false,
  },
});
