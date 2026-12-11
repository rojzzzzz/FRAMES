import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { weeklyBaseline, weeklyMutationShards, weeklyRunAllowed } from './mutation-weekly-policy.ts';

const [command] = process.argv.slice(2);
if (command === 'plan') {
  const since = Date.now() - 7 * 86_400_000;
  const runs = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp',
    `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/mutation-weekly.yml/runs?per_page=100`], { encoding: 'utf8' }));
  const previous = runs.flatMap(page => page.workflow_runs).flatMap(run => {
    if (run.name !== 'Weekly mutation baseline' || Date.parse(run.updated_at) < since) return [];
    // Include earlier attempts: a completed baseline still counts when its workflow is rerun.
    const pages = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp',
      `repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${run.id}/jobs?filter=all&per_page=100`], { encoding: 'utf8' }));
    return pages.flatMap(page => page.jobs)
      .filter(job => job.name === 'baseline')
      .map(job => ({ conclusion: job.conclusion, completedAt: job.completed_at ? Date.parse(job.completed_at) : null }));
  });
  if (!weeklyRunAllowed(previous, Date.now())) {
    appendFileSync(process.env.GITHUB_OUTPUT, 'run=false\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'Full mutation run skipped: a baseline already completed successfully in the last seven days.\n');
  } else {
    const files = [...globSync('src/domain/**/*.ts'), 'src/server/access.ts'].sort();
    const shards = weeklyMutationShards(files.map(file => ({ file: file.replaceAll('\\', '/'), lines: readFileSync(file, 'utf8').split(/\r?\n/).length })));
    mkdirSync('reports/mutation', { recursive: true });
    writeFileSync('reports/mutation/shards.json', JSON.stringify(shards, null, 2));
    appendFileSync(process.env.GITHUB_OUTPUT, `run=true\nmatrix=${JSON.stringify({ include: shards })}\n`);
  }
} else if (command === 'restore') {
  const name = `mutation-incremental-${process.env.MUTATION_SHARD_ID}`;
  const pages = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp',
    `repos/${process.env.GITHUB_REPOSITORY}/actions/artifacts?name=${name}&per_page=100`], { encoding: 'utf8' }));
  const artifact = pages.flatMap(page => page.artifacts)
    .filter(item => !item.expired && String(item.workflow_run.id) !== process.env.GITHUB_RUN_ID)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (artifact) {
    const directory = '.scratch/mutation-incremental';
    execFileSync('gh', ['run', 'download', String(artifact.workflow_run.id), '--name', name, '--dir', directory], { stdio: 'inherit' });
    mkdirSync('reports/mutation', { recursive: true });
    copyFileSync(`${directory}/incremental.json`, 'reports/mutation/incremental.json');
    console.log(`Restored incremental results from run ${artifact.workflow_run.id}.`);
  } else {
    console.log('No retained incremental results; testing this shard from scratch.');
  }
} else if (command === 'baseline') {
  const shards = JSON.parse(readFileSync('reports/mutation/shards.json', 'utf8'));
  const results = globSync('reports/mutation/shards/*/result.json').map(file => JSON.parse(readFileSync(file, 'utf8')));
  const baseline = { ...weeklyBaseline(shards.map(shard => shard.selector), results), run: process.env.GITHUB_SERVER_URL
    + '/' + process.env.GITHUB_REPOSITORY + '/actions/runs/' + process.env.GITHUB_RUN_ID };
  writeFileSync('reports/mutation/baseline.json', JSON.stringify(baseline, null, 2));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `**live:** Complete src/domain mutation baseline: ${baseline.score.toFixed(2)}%, ${baseline.domainMutants} mutants, commit ${baseline.commit}. [Run](${baseline.run})\n`);
} else {
  throw new Error('Expected plan, restore or baseline');
}
