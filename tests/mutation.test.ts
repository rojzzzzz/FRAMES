import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { domainMutationScore } from '../scripts/mutation-score.ts';

const script = resolve('scripts/mutation.mjs');
const build = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('vite', () => ({ build }));
const folders: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true })));
});

it('builds the browser from original source into the sandbox without creating its dependency link early', async () => {
  const sourceRoot = resolve('.scratch/original-source');
  vi.stubEnv('FRAMES_MUTATION_SOURCE_ROOT', sourceRoot);
  await import(resolve('scripts/mutation-build.mjs'));
  expect(build).toHaveBeenCalledWith({ root: sourceRoot, configFile: join(sourceRoot, 'vite.config.ts'),
    configLoader: 'native', cacheDir: resolve('.scratch/vite-cache'), build: { outDir: resolve('dist/client'), emptyOutDir: true } });
});

it('captures the source checkout before Stryker enters its sandbox, including direct CLI runs', () => {
  const config = pathToFileURL(resolve('stryker.config.mjs')).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `await import(${JSON.stringify(config)}); console.log(process.env.FRAMES_MUTATION_SOURCE_ROOT);`], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(resolve(result.stdout.trim())).toBe(resolve('.'));
});

it('checks every board rule against isolated domain tests without a host build', async () => {
  const { default: config } = await import(resolve('stryker.domain.config.mjs'));
  const { default: unit } = await import(resolve('vitest.unit.config.mjs'));
  const { default: mutation } = await import(resolve(config.vitest.configFile));
  expect(config.mutate).toEqual(['src/domain/**/*.ts']);
  expect(config.buildCommand).toBe('');
  expect(config.thresholds.break).toBe(100);
  expect(mutation.test.include).toEqual(unit.test.include);
  expect(mutation.test.isolate).toBe(true);
});

async function fakeStrykerHook() {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-stryker-'));
  folders.push(cwd);
  const fake = `export class Stryker {
    constructor(options) { this.options = { thresholds: { break: 80 }, ...options }; }
    async runMutationTest() {
      console.log('Stryker break threshold: ' + this.options.thresholds.break);
      if (process.env.FRAMES_MUTATION_TEST_ERROR === '1') throw new Error('Mutation runner failed');
      if (this.options.thresholds.break > 50) process.exitCode = 1;
      return [{fileName:'src/domain/board.ts',status:'Killed'}, {fileName:'src/domain/board.ts',status:'Survived'}];
    }
  }`;
  const hook = join(cwd, 'hook.mjs');
  // Replace only the external Stryker package: these CLI tests never execute real mutants.
  await writeFile(hook, `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === '@stryker-mutator/core') return { url: ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fake))}, shortCircuit: true };
      return next(specifier, context);
    } });`);
  return pathToFileURL(hook).href;
}

it('reports low scores until enforcement is enabled after recording a baseline', async () => {
  const hook = await fakeStrykerHook();
  const report = spawnSync(process.execPath, ['--import', hook, script, '--all'], { encoding: 'utf8' });
  expect(report.status).toBe(0);
  expect(report.stdout).toContain('Stryker break threshold: 0');
  expect(report.stdout).toContain('Domain mutation score: 50.00%');
  const enforced = spawnSync(process.execPath, ['--import', hook, script, '--all', '--enforce'], { encoding: 'utf8' });
  expect(enforced.status).toBe(1);
  expect(enforced.stdout).toContain('Stryker break threshold: 80');
});

it('still fails on real runner errors in report-only mode', async () => {
  const hook = await fakeStrykerHook();
  const report = spawnSync(process.execPath, ['--import', hook, script, '--all'], {
    encoding: 'utf8', env: { ...process.env, FRAMES_MUTATION_TEST_ERROR: '1' },
  });
  expect(report.status).toBe(1);
  expect(report.stderr).toContain('Mutation runner failed');
});

it('scores the domain independently so access-table kills cannot hide surviving board rules', () => {
  expect(domainMutationScore([
    { fileName: 'C:\\repo\\src\\domain\\board.ts', status: 'Killed' },
    { fileName: 'src/domain/board.ts', status: 'Timeout' },
    { fileName: 'src/domain/board.ts', status: 'Survived' },
    { fileName: '/repo/src/domain/board.ts', status: 'NoCoverage' },
    { fileName: 'src/domain/board.ts', status: 'CompileError' },
    { fileName: 'src/domain/board.ts', status: 'RuntimeError' },
    { fileName: 'src/domain/board.ts', status: 'Ignored' },
    { fileName: 'src/server/access.ts', status: 'Killed' },
  ])).toBe(50);
});

it('lists added and edited lines without unchanged lines, removed lines, removed files or unrelated files', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-mutation-'));
  folders.push(cwd);
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  await mkdir(join(cwd, 'src/domain'), { recursive: true });
  await mkdir(join(cwd, 'src/server'), { recursive: true });
  await writeFile(join(cwd, 'src/domain/board.ts'), 'const board = 1;\nconst stable = 1;\nconst obsolete = 1;\nconst middle = 1;\nconst tail = 1;\n');
  await writeFile(join(cwd, 'src/domain/deleted.ts'), 'export const deleted = 1;');
  git('init', '--initial-branch=main');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'base');
  await writeFile(join(cwd, 'src/domain/board.ts'), 'const board = 2;\nconst stable = 1;\nconst middle = 1;\nconst tail = 2;\nconst extra = 1;\n');
  await writeFile(join(cwd, 'src/domain/added.ts'), 'export const added = 1;');
  await writeFile(join(cwd, 'src/server/access.ts'), 'export const access = 1;\nexport const other = 2;\n');
  await writeFile(join(cwd, 'src/server/http.ts'), 'export const http = 1;');
  await rm(join(cwd, 'src/domain/deleted.ts'));
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'change');
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD~1', '--list'], { cwd, encoding: 'utf8' }).trim().split('\n'))
    .toEqual(['src/domain/added.ts:1-1', 'src/domain/board.ts:1-1', 'src/domain/board.ts:4-5', 'src/server/access.ts:1-2']);
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD', '--list'], { cwd, encoding: 'utf8' }).trim()).toBe('');
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD'], { cwd, encoding: 'utf8' }).trim())
    .toBe('No changed board rules or access files to mutate.');
  expect(execFileSync(process.execPath, [script, '--all', '--list'], { cwd, encoding: 'utf8' }).trim().split('\n'))
    .toEqual(['src/domain/**/*.ts', 'src/server/access.ts']);
});
