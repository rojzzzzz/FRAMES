import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mutationBudgetMinutes } from './mutation-policy.ts';

const started = Date.now();

const { values } = parseArgs({ options: {
  all: { type: 'boolean', default: false },
  base: { type: 'string', default: 'origin/main' },
  list: { type: 'boolean', default: false },
  enforce: { type: 'boolean', default: false },
  shard: { type: 'string' },
} });
const scope = ['src/domain/**/*.ts', 'src/server/access.ts'];
const mutate = values.all ? scope : [];
let shard;
if (values.shard) {
  const match = /^(src\/domain\/[^:]+\.ts|src\/server\/access\.ts):(\d+)-(\d+)$/.exec(values.shard);
  if (!match || Number(match[2]) < 1 || Number(match[3]) < Number(match[2]) || values.all) throw new Error('Invalid weekly shard');
  shard = { selector: values.shard, file: match[1], start: Number(match[2]), end: Number(match[3]) };
  mutate.push(shard.file);
} else if (!values.all) {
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
  const seed = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const changedLines = values.all || shard ? 0 : mutate.reduce((sum, selector) => {
    const [, start, end] = /:(\d+)-(\d+)$/.exec(selector);
    return sum + Number(end) - Number(start) + 1;
  }, 0);
  const budgetMinutes = mutationBudgetMinutes(changedLines);
  const settings = { seed, shard, ...(values.all || shard ? {} : { changedLines, budgetMinutes, deadline: started + budgetMinutes * 60_000 }) };
  process.env.FRAMES_MUTATION_SETTINGS = JSON.stringify(settings);
  rmSync('reports/mutation/budget.json', { force: true });
  rmSync('reports/mutation/result.json', { force: true });
  const results = await new Stryker({
    mutate, thresholds,
    plugins: ['@stryker-mutator/vitest-runner', resolve('scripts/mutation-reporter.mjs')],
    reporters: ['budget', 'clear-text', 'progress', 'json', 'html'],
    ...(shard ? { incremental: true, incrementalFile: 'reports/mutation/incremental.json' } : {}),
  }).runMutationTest();
  const mutants = results.filter(mutant => !shard || (mutant.location.start.line + 1 >= shard.start && mutant.location.start.line + 1 <= shard.end));
  const score = domainMutationScore(mutants);
  // The fake runner in CLI tests supplies only scores, so there may be no reporter output.
  const budget = existsSync('reports/mutation/budget.json') ? JSON.parse(readFileSync('reports/mutation/budget.json', 'utf8')) : settings;
  mkdirSync('reports/mutation', { recursive: true });
  writeFileSync('reports/mutation/result.json', JSON.stringify({ ...budget, elapsedMs: Date.now() - started, score, mutants }, null, 2));
  if (score !== undefined) {
    console.log(`Domain mutation score: ${score.toFixed(2)}% (target 80%; ${values.enforce ? 'blocking' : 'report only'}).`);
    if (values.enforce && score < 80) process.exitCode = 1;
  } else {
    console.log('No measured domain mutation score: no scored domain mutants in this selection.');
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `Mutation scope: ${shard ? values.shard : values.all ? 'full' : `${changedLines} changed lines; ${budgetMinutes}-minute budget`}.\n\n`
      + `${budget.sampled ? '**Sampled**' : 'Full selection'}: ${budget.selected ?? '?'} / ${budget.eligible ?? '?'} runnable mutants. `
      + `Domain score: ${score === undefined ? 'not measured (no scored domain mutants)' : `${score.toFixed(2)}%`}.\n`);
  }
}
