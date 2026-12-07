import { access, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanup, project, repository, startHost } from '../tests/helpers.ts';

const prefix = resolve(process.argv[2]);
const installed = join(prefix, 'node_modules', '@frames-app', 'local');
const required = ['src/client/main.tsx', 'src/domain/board.ts', 'src/server/host.ts', 'src/server/guides/large-documents/SKILL.md', 'scripts/notices.mjs', 'dist/server/host.js', 'dist/domain/board.js', 'dist/client/index.html', 'dist/client/LICENSE', 'dist/client/THIRD_PARTY_NOTICES.txt', 'docs/board-format.md', 'LICENSE', 'THIRD_PARTY_NOTICES.txt'];
for (const path of required) await access(join(installed, path));
const shim = join(prefix, 'frames.cmd'); await access(shim);
const help = await promisify(execFile)('cmd.exe', ['/d', '/c', shim, '--help'], { windowsHide: true });
if (!help.stdout.includes('frames [project-folder]')) throw new Error('Installed Windows command did not return its usage.');
const folder = await project('Installed package café ');
let host;
try {
  host = await startHost(folder, [], join(installed, 'bin', 'frames.mjs'));
  const response = await fetch(host.url + 'api/board'), board = await response.json();
  if (response.status !== 200 || board.format !== 'frames-board' || board.version !== 1 || board.objects.length) throw new Error('Packaged host could not initialize an independent project.');
  const html = await (await fetch(host.url)).text(); if (!html.includes('FRAMES')) throw new Error('Packaged client was not served.');
  const disk = JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'));
  if (disk.id !== board.id) throw new Error('Packaged host did not persist its board.');
  await writeFile(join(repository, 'docs', 'evidence', 'F04', 'package-verification.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), node: process.version, windowsShim: true, packagedHost: true, independentProjectFolder: true, persistedBoard: true, requiredFiles: required }, null, 2) + '\n');
  console.log('Verified installed Windows shim, packaged server/client, source/notices, and project-local storage.');
} finally { await host?.stop(); await cleanup(folder); }
