/**
 * How many test files Vitest runs at once. Its default, one less than the processors, ignores memory, and many files here start
 * hosts, git, npm or a headless Edge of their own: 11 workers on a 10 GiB PC left it under 100 MB free and tests timing out
 * (docs/measurements/wr-10.md). VITEST_MAX_WORKERS or --maxWorkers still overrides it.
 */
export function testWorkers(processors: number, totalMemoryBytes: number) {
  const byMemory = Math.floor(totalMemoryBytes / (2 * 1024 ** 3));
  return Math.max(1, Math.min(processors - 1, byMemory));
}
