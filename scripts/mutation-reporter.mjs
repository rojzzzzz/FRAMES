import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mutationSampleSize } from './mutation-policy.ts';

class BudgetReporter {
  onMutationTestingPlanReady({ mutantPlans }) {
    const settings = JSON.parse(process.env.FRAMES_MUTATION_SETTINGS ?? '{}');
    const owns = plan => !settings.shard || (plan.mutant.location.start.line + 1 >= settings.shard.start
      && plan.mutant.location.start.line + 1 <= settings.shard.end);
    const eligible = mutantPlans.filter(plan => owns(plan) && plan.plan === 'Run');
    const count = settings.deadline === undefined ? eligible.length
      : mutationSampleSize(eligible.map(plan => plan.runOptions.timeout), settings.deadline - Date.now());
    const hash = plan => createHash('sha256').update(`${settings.seed}:${plan.mutant.id}`).digest('hex');
    const selected = new Set([...eligible].sort((a, b) => hash(a).localeCompare(hash(b))).slice(0, count));
    for (const plan of mutantPlans) {
      const reason = !owns(plan) ? 'Owned by another weekly shard'
        : plan.plan === 'Run' && !selected.has(plan) ? 'Outside time-budget sample' : undefined;
      if (reason) {
        // Stryker 10.1.1 executes these same plan objects after this synchronous hook.
        // Keep this adapter covered by the real-core integration test when upgrading Stryker.
        plan.plan = 'EarlyResult';
        plan.mutant = { ...plan.mutant, status: 'Ignored', statusReason: reason };
      }
    }
    const summary = { ...settings, eligible: eligible.length, selected: count, sampled: count < eligible.length };
    mkdirSync('reports/mutation', { recursive: true });
    writeFileSync('reports/mutation/budget.json', JSON.stringify(summary, null, 2));
    console.log(`Mutation budget: ${count}/${eligible.length} runnable mutants selected${summary.sampled ? ' (sampled)' : ''}.`);
  }
}

export const strykerPlugins = [{ kind: 'Reporter', name: 'budget', injectableClass: BudgetReporter }];
