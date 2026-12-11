import { fileURLToPath } from 'node:url';

// Browser assets run outside Stryker's test-runner process. Build them from the
// original source, not instrumented modules whose tracking code inflates bundles.
process.env.FRAMES_MUTATION_SOURCE_ROOT = fileURLToPath(new URL('.', import.meta.url));

export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  mutate: ['src/domain/**/*.ts', 'src/server/access.ts'],
  coverageAnalysis: 'perTest',
  tsconfigFile: '',
  buildCommand: 'npm run build:mutation',
  concurrency: 2,
  dryRunTimeoutMinutes: 15,
  reporters: ['clear-text', 'progress', 'json', 'html'],
  thresholds: { high: 80, low: 80, break: 0 },
  ignorePatterns: ['.scratch/**', 'reports/**', '.scratch-*.log'],
};
