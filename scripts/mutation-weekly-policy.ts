import { domainMutationScore } from './mutation-score.ts';

export function weeklyMutationShards(files: readonly { file: string; lines: number }[]) {
  return files.flatMap(({ file, lines }) => Array.from({ length: Math.ceil(lines / 100) }, (_, index) => {
    const start = index * 100 + 1;
    return { id: `${file.replaceAll(/[^a-zA-Z0-9]/g, '-')}-${start}`, selector: `${file}:${start}-${Math.min(start + 99, lines)}` };
  }));
}

export function weeklyRunAllowed(previous: readonly { conclusion: string | null; completedAt: number | null }[], now: number): boolean {
  return previous.every(run => run.conclusion !== 'success' || (run.completedAt !== null && now - run.completedAt >= 7 * 86_400_000));
}

type WeeklyResult = {
  shard: { selector: string }; seed: string; sampled: boolean;
  mutants: { fileName: string; id: string; status: string; location: unknown; mutatorName: string; replacement: string }[];
};

export function weeklyBaseline(expected: readonly string[], results: readonly WeeklyResult[]) {
  const selectors = results.map(result => result.shard.selector);
  if (selectors.length !== expected.length || new Set(selectors).size !== expected.length || expected.some(selector => !selectors.includes(selector))) {
    throw new Error('Missing or duplicate weekly shards');
  }
  const commit = results[0]?.seed;
  const mutants = results.flatMap(result => result.mutants);
  if (!commit || results.some(result => result.seed !== commit || result.sampled)
    || mutants.some(mutant => !['Killed', 'Survived', 'Timeout', 'NoCoverage', 'Ignored', 'CompileError', 'RuntimeError'].includes(mutant.status))) {
    throw new Error('Incomplete weekly run');
  }
  const identities = mutants.map(mutant => JSON.stringify([mutant.fileName, mutant.location, mutant.mutatorName, mutant.replacement]));
  if (new Set(identities).size !== identities.length) throw new Error('Duplicate weekly mutants');
  const score = domainMutationScore(mutants);
  if (score === undefined) throw new Error('No measured domain baseline');
  return { commit, score, domainMutants: mutants.filter(mutant => mutant.fileName.replaceAll('\\', '/').includes('src/domain/')).length, shards: results.length };
}
