import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { domainMutationScore } from '../scripts/mutation-score.ts';

const script = resolve('scripts/mutation.mjs');
const mutationBuild = resolve('scripts/mutation-build.mjs');
const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });

it('builds the mutation client without creating a node_modules directory that blocks Stryker linking dependencies', async () => {
  await mkdir('.scratch', { recursive: true });
  const cwd = await mkdtemp(resolve('.scratch/mutation-build-'));
  folders.push(cwd);
  await Promise.all(['src', 'public', 'index.html', 'vite.config.ts', 'tsconfig.json'].map(file => cp(file, join(cwd, file), { recursive: true })));
  execFileSync(process.execPath, [mutationBuild], { cwd, stdio: 'pipe' });
  expect(existsSync(join(cwd, 'dist/client/index.html'))).toBe(true);
  expect(existsSync(join(cwd, 'node_modules'))).toBe(false);
}, 60_000);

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

it('lists only changed board rules and access files, including additions but excluding deletions', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'frames-mutation-'));
  folders.push(cwd);
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  await mkdir(join(cwd, 'src/domain'), { recursive: true });
  await mkdir(join(cwd, 'src/server'), { recursive: true });
  await writeFile(join(cwd, 'src/domain/board.ts'), 'export const board = 1;');
  await writeFile(join(cwd, 'src/domain/deleted.ts'), 'export const deleted = 1;');
  git('init', '--initial-branch=main');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'base');
  await writeFile(join(cwd, 'src/domain/board.ts'), 'export const board = 2;');
  await writeFile(join(cwd, 'src/domain/added.ts'), 'export const added = 1;');
  await writeFile(join(cwd, 'src/server/access.ts'), 'export const access = 1;');
  await writeFile(join(cwd, 'src/server/http.ts'), 'export const http = 1;');
  await rm(join(cwd, 'src/domain/deleted.ts'));
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'change');
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD~1', '--list'], { cwd, encoding: 'utf8' }).trim().split('\n'))
    .toEqual(['src/domain/added.ts', 'src/domain/board.ts', 'src/server/access.ts']);
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD', '--list'], { cwd, encoding: 'utf8' }).trim()).toBe('');
  expect(execFileSync(process.execPath, [script, '--base', 'HEAD'], { cwd, encoding: 'utf8' }).trim())
    .toBe('No changed board rules or access files to mutate.');
  expect(execFileSync(process.execPath, [script, '--all', '--list'], { cwd, encoding: 'utf8' }).trim().split('\n'))
    .toEqual(['src/domain/**/*.ts', 'src/server/access.ts']);
});
