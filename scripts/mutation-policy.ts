export function mutationBudgetMinutes(changedLines: number): number {
  return changedLines <= 50 ? 30 : 45;
}

export function mutationSampleSize(timeoutsMs: readonly number[], remainingMs: number): number {
  if (timeoutsMs.length === 0) return 0;
  // Use the slowest timeout, plus dispatch cost, so sampling does not favor cheap mutants.
  const cost = Math.max(...timeoutsMs) + 1000;
  return Math.min(timeoutsMs.length, Math.max(0, Math.floor((remainingMs - 120_000) / cost)));
}
