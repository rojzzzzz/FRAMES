import { availableParallelism, totalmem } from 'node:os';
import { defineConfig } from 'vitest/config';
import { testWorkers } from './tests/test-workers';
export default defineConfig({ test: { include: ['tests/*.test.ts'], testTimeout: 20000, maxWorkers: testWorkers(availableParallelism(), totalmem()), globalSetup: ['tests/global-setup.ts'] } });
