import base from './stryker.config.mjs';

// Exercise the entire domain with pure tests. The weekly run also builds the host and measures access.ts.
export default {
  ...base,
  mutate: ['src/domain/**/*.ts'],
  vitest: { configFile: 'vitest.mutation.config.mjs' },
  buildCommand: '',
  thresholds: { ...base.thresholds, break: 100 },
};
