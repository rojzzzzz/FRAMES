import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  all: { type: 'boolean', default: false },
  base: { type: 'string', default: 'origin/main' },
  list: { type: 'boolean', default: false },
} });
const scope = ['src/domain/**/*.ts', 'src/server/access.ts'];
const mutate = values.all ? scope : execFileSync('git', [
  'diff', '--name-only', '--diff-filter=ACMR', `${values.base}...HEAD`, '--', 'src/domain', 'src/server/access.ts',
], { encoding: 'utf8' }).trim().split(/\r?\n/)
  .filter(file => file.endsWith('.ts') && existsSync(file)).sort();

if (values.list) {
  console.log(mutate.join('\n'));
} else if (mutate.length === 0) {
  console.log('No changed board rules or access files to mutate.');
} else {
  const { Stryker } = await import('@stryker-mutator/core');
  const { domainMutationScore } = await import('./mutation-score.ts');
  const score = domainMutationScore(await new Stryker({ mutate }).runMutationTest());
  if (score !== undefined) {
    console.log(`Domain mutation score: ${score.toFixed(2)}% (minimum 80%).`);
    if (score < 80) process.exitCode = 1;
  }
}
