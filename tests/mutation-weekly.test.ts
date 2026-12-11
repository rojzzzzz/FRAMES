import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { weeklyMutationShards, weeklyRunAllowed, weeklyBaseline } from '../scripts/mutation-weekly-policy.ts';

it('splits every source file into exhaustive nonoverlapping 100-line ownership ranges', () => {
  expect(weeklyMutationShards([{ file: 'src/domain/board.ts', lines: 201 }, { file: 'src/server/access.ts', lines: 2 }]))
    .toEqual([
      { id: 'src-domain-board-ts-1', selector: 'src/domain/board.ts:1-100' },
      { id: 'src-domain-board-ts-101', selector: 'src/domain/board.ts:101-200' },
      { id: 'src-domain-board-ts-201', selector: 'src/domain/board.ts:201-201' },
      { id: 'src-server-access-ts-1', selector: 'src/server/access.ts:1-2' },
    ]);
});

it('lets failed, cancelled and gate-only attempts retry, but blocks a completed baseline including manual reruns', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-weekly-gate-'));
  try {
    await mkdir(join(cwd, 'src/domain'), { recursive: true });
    await mkdir(join(cwd, 'src/server'), { recursive: true });
    await writeFile(join(cwd, 'src/domain/board.ts'), 'export const board = true;');
    await writeFile(join(cwd, 'src/server/access.ts'), 'export const access = true;');
    const hook = join(cwd, 'gh.mjs');
    await writeFile(hook, `import child from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
      child.execFileSync = (command, args) => {
        if (command !== 'gh') throw new Error('Unexpected command');
        return JSON.stringify(args.some(arg => arg.includes('/jobs'))
          ? [{ jobs: [
            { name: 'Mutation shard (board-1)', conclusion: process.env.OUTCOME, started_at: new Date().toISOString() },
            { name: 'baseline', conclusion: process.env.OUTCOME, completed_at: new Date().toISOString() }
          ] }]
          : [{ workflow_runs: [{ id: 1, name: 'Weekly mutation baseline', created_at: '2020-01-01', updated_at: new Date().toISOString() }] }]);
      }; syncBuiltinESMExports();`);
    const run = async (outcome: string) => {
      await writeFile(join(cwd, 'output'), '');
      execFileSync(process.execPath, ['--import', pathToFileURL(hook).href, resolve('scripts/mutation-weekly.mjs'), 'plan'], {
        cwd, env: { ...process.env, GITHUB_RUN_ID: '1', GITHUB_REPOSITORY: 'test/repo',
          GITHUB_OUTPUT: join(cwd, 'output'), GITHUB_STEP_SUMMARY: join(cwd, 'summary'), OUTCOME: outcome },
      });
      return readFile(join(cwd, 'output'), 'utf8');
    };
    expect(await run('failure')).toContain('run=true');
    expect(await run('cancelled')).toContain('run=true');
    expect(await run('skipped')).toContain('run=true');
    expect(await run('success')).toBe('run=false\n');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

it('limits only successfully completed baselines within seven days', () => {
  const now = Date.UTC(2026, 11, 11);
  expect(weeklyRunAllowed([], now)).toBe(true);
  expect(weeklyRunAllowed([{ conclusion: 'success', completedAt: now - 7 * 86_400_000 }], now)).toBe(true);
  expect(weeklyRunAllowed([{ conclusion: 'success', completedAt: now - 7 * 86_400_000 + 1 }], now)).toBe(false);
  expect(weeklyRunAllowed([{ conclusion: 'failure', completedAt: now }], now)).toBe(true);
  expect(weeklyRunAllowed([{ conclusion: 'cancelled', completedAt: now }], now)).toBe(true);
  expect(weeklyRunAllowed([{ conclusion: null, completedAt: null }], now)).toBe(true);
});

it('restores incremental results from a retained artifact after the seven-day Actions cache window', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-weekly-restore-'));
  try {
    const hook = join(cwd, 'gh.mjs');
    await writeFile(hook, `import child from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
      import { mkdirSync, writeFileSync } from 'node:fs';
      child.execFileSync = (command, args) => {
        if (command !== 'gh') throw new Error('Unexpected command');
        if (args[0] === 'api') return JSON.stringify([{ artifacts: [
          { expired: true, workflow_run: { id: 3 }, created_at: '2026-12-10' },
          { expired: false, workflow_run: { id: 2 }, created_at: '2026-12-04' }
        ] }]);
        if (args[2] !== '2') throw new Error('Wrong incremental run');
        const dir = args[args.indexOf('--dir') + 1];
        mkdirSync(dir, { recursive: true }); writeFileSync(dir + '/incremental.json', '{"files":{}}');
        return '';
      }; syncBuiltinESMExports();`);
    execFileSync(process.execPath, ['--import', pathToFileURL(hook).href, resolve('scripts/mutation-weekly.mjs'), 'restore'], {
      cwd, env: { ...process.env, GITHUB_RUN_ID: '4', GITHUB_REPOSITORY: 'test/repo', MUTATION_SHARD_ID: 'board-1' },
    });
    expect(await readFile(join(cwd, 'reports/mutation/incremental.json'), 'utf8')).toBe('{"files":{}}');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

it('records the domain baseline only after every unsampled shard of the same commit succeeds', () => {
  const result = (selector: string, status: string, fileName = 'src/domain/board.ts') => ({
    shard: { selector }, seed: 'abc', sampled: false,
    mutants: [{ fileName, id: selector, status, location: { start: { line: 0, column: 0 } }, mutatorName: 'Boolean', replacement: 'false' }],
  });
  const first = result('a', 'Killed');
  const second = result('b', 'Survived', 'src/domain/other.ts');
  expect(weeklyBaseline(['a', 'b', 'access'], [first, second, result('access', 'Killed', 'src/server/access.ts')]))
    .toMatchObject({ commit: 'abc', score: 50, domainMutants: 2, shards: 3 });
  expect(() => weeklyBaseline(['a', 'b'], [first])).toThrow('Missing or duplicate weekly shards');
  expect(() => weeklyBaseline(['a'], [{ ...first, sampled: true }])).toThrow('Incomplete weekly run');
  expect(() => weeklyBaseline(['a', 'b'], [first, { ...second, seed: 'different' }])).toThrow('Incomplete weekly run');
  // A mutant still waiting to run means the shard did not finish.
  expect(() => weeklyBaseline(['a'], [{ ...first, mutants: [{ ...first.mutants[0]!, status: 'Pending' }] }])).toThrow('Incomplete weekly run');
});

it('accepts mutants that crashed the test runner, without scoring them, like Stryker', () => {
  const shard = (selector: string, status: string) => ({
    shard: { selector }, seed: 'abc', sampled: false,
    mutants: [{ fileName: 'src/domain/board.ts', id: selector, status, location: { start: { line: Number(selector.length), column: 0 } }, mutatorName: 'Boolean', replacement: selector }],
  });
  expect(weeklyBaseline(['k', 'crash'], [shard('k', 'Killed'), shard('crash', 'RuntimeError')]))
    .toMatchObject({ score: 100, domainMutants: 2, shards: 2 });
});
