import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mutationBudgetMinutes, mutationSampleSize } from '../scripts/mutation-policy.ts';

it('gives up to 50 changed target lines 30 minutes and larger changes 45 minutes', () => {
  expect(mutationBudgetMinutes(0)).toBe(30);
  expect(mutationBudgetMinutes(50)).toBe(30);
  expect(mutationBudgetMinutes(51)).toBe(45);
});

it('executes every mutant exactly once across weekly ranges, including blocks crossing a boundary', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-mutation-budget-'));
  try {
    await mkdir(join(cwd, 'src/domain'), { recursive: true });
    await writeFile(join(cwd, 'src/domain/board.ts'), 'export function board(x) {\n if (x > 1) {\n return true;\n }\n return false;\n}\n');
    await writeFile(join(cwd, 'runner.mjs'), `class Runner {
      capabilities() { return { reloadEnvironment: true }; }
      async dryRun() { return { status: 'complete', tests: [{ id: 'test', name: 'test', status: 'success', timeSpentMs: 1 }] }; }
      async mutantRun() { return { status: 'killed', killedBy: ['test'], failureMessage: 'fake test', nrOfTests: 1 }; }
    }
    export const strykerPlugins = [{ kind: 'TestRunner', name: 'fake', injectableClass: Runner }];`);
    const core = pathToFileURL(resolve('node_modules/@stryker-mutator/core/dist/src/index.js')).href;
    const plugin = resolve('scripts/mutation-reporter.mjs');
    await writeFile(join(cwd, 'stryker.config.json'), JSON.stringify({
      mutate: ['src/domain/board.ts'], plugins: [join(cwd, 'runner.mjs'), plugin],
      testRunner: 'fake', coverageAnalysis: 'off', concurrency: 1, tsconfigFile: '', disableTypeChecks: false,
      reporters: ['budget', 'json'], thresholds: { break: 0 }, timeoutMS: 60_000,
    }));
    const run = async (settings: object) => {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e',
        `import { Stryker } from ${JSON.stringify(core)}; await new Stryker({}).runMutationTest();`], {
        cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, FRAMES_MUTATION_SETTINGS: JSON.stringify(settings) },
      });
      expect(result.stderr + result.stdout).not.toContain('Error');
      expect(result.status, result.error?.message ?? result.stdout + result.stderr).toBe(0);
      const report = JSON.parse(await readFile(join(cwd, 'reports/mutation/mutation.json'), 'utf8')) as {
        files: Record<string, { mutants: { id: string; status: string; location: { start: { line: number } } }[] }>;
      };
      return report.files['src/domain/board.ts']!.mutants.filter(mutant => mutant.status !== 'Ignored').map(mutant => mutant.id);
    };
    const full = await run({});
    expect(full.length).toBeGreaterThan(3);
    const first = await run({ shard: { start: 1, end: 3 } });
    const second = await run({ shard: { start: 4, end: 7 } });
    expect([...first, ...second].sort()).toEqual(full.sort());
    expect(new Set([...first, ...second]).size).toBe(full.length);
    const sample = await run({ deadline: Date.now() + 250_000, seed: 'fixture' });
    expect(sample.length).toBeGreaterThan(0);
    expect(sample.length).toBeLessThan(full.length);
    const budget = JSON.parse(await readFile(join(cwd, 'reports/mutation/budget.json'), 'utf8')) as { sampled: boolean; selected: number };
    expect(budget.sampled).toBe(true);
    expect(budget.selected).toBe(sample.length);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 180_000);

it('reserves two minutes for reporting and bounds even the slowest sampled mutants without relying on parallelism', () => {
  expect(mutationSampleSize([60_000, 10_000, 60_000], 310_000)).toBe(3);
  expect(mutationSampleSize([60_000, 10_000, 60_000], 250_000)).toBe(2);
  expect(mutationSampleSize([60_000], 180_000)).toBe(0);
  expect(mutationSampleSize([], 300_000)).toBe(0);
  expect(mutationSampleSize([1000], 0)).toBe(0);
});
