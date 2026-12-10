import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  all: { type: 'boolean', default: false },
  base: { type: 'string', default: 'origin/main' },
  list: { type: 'boolean', default: false },
  enforce: { type: 'boolean', default: false },
} });
const scope = ['src/domain/**/*.ts', 'src/server/access.ts'];
const mutate = values.all ? scope : [];
if (!values.all) {
  const diff = execFileSync('git', [
    '-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color', '-U0', '--diff-filter=ACMR',
    `${values.base}...HEAD`, '--', 'src/domain', 'src/server/access.ts',
  ], { encoding: 'utf8' });
  let file;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) file = undefined;
    if (line.startsWith('+++ ')) {
      const path = line.slice(4);
      const decoded = path.startsWith('"') ? JSON.parse(path) : path;
      file = decoded.startsWith('b/') ? decoded.slice(2) : undefined;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !file || !existsSync(file)) continue;
    if (!(file.startsWith('src/domain/') && file.endsWith('.ts')) && file !== 'src/server/access.ts') continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count > 0) mutate.push(`${file}:${start}-${start + count - 1}`);
  }
}

if (values.list) {
  console.log(mutate.join('\n'));
} else if (mutate.length === 0) {
  console.log('No changed board rules or access files to mutate.');
} else {
  const { Stryker } = await import('@stryker-mutator/core');
  const { domainMutationScore } = await import('./mutation-score.ts');
  const thresholds = { high: 80, low: 80, break: values.enforce ? 80 : 0 };
  const score = domainMutationScore(await new Stryker({ mutate, thresholds }).runMutationTest());
  if (score !== undefined) {
    console.log(`Domain mutation score: ${score.toFixed(2)}% (target 80%; ${values.enforce ? 'blocking' : 'report only'}).`);
    if (values.enforce && score < 80) process.exitCode = 1;
  }
}
