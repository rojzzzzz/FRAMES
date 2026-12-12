import unit from './vitest.unit.config.mjs';

// Stryker collects coverage per file. Shared Vitest modules would retain the first file's coverage context.
export default { test: { ...unit.test, isolate: true } };
