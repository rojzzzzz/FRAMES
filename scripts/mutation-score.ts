/** Match Stryker's score: invalid and ignored mutants do not count as evidence for or against the tests. */
export function domainMutationScore(mutants: readonly { fileName: string; status: string }[]): number | undefined {
  const domain = mutants.filter(mutant => /(?:^|\/)src\/domain\//.test(mutant.fileName.replaceAll('\\', '/')));
  const detected = domain.filter(mutant => mutant.status === 'Killed' || mutant.status === 'Timeout').length;
  const missed = domain.filter(mutant => mutant.status === 'Survived' || mutant.status === 'NoCoverage').length;
  return detected + missed === 0 ? undefined : 100 * detected / (detected + missed);
}
