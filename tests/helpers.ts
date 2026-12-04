import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import type { NewObject } from '../src/domain/board';

export const repository = fileURLToPath(new URL('../', import.meta.url));
const temporaryRoot = resolve(repository, '.scratch', 'product-tests');
export async function project(prefix = 'Project café ') { await mkdir(temporaryRoot, { recursive: true }); return mkdtemp(join(temporaryRoot, prefix)); }
export async function cleanup(path: string) {
  const target = resolve(path);
  if (!target.startsWith(temporaryRoot + sep)) throw new Error('Test cleanup must stay inside the test workspace.');
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
export function object(id: string = crypto.randomUUID(), type = 'note'): NewObject {
  return { id, type, content: { text: 'Original · 日本語' }, geometry: { x: 100, y: 100, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } };
}
export async function startHost(folder: string, extra: string[] = [], entrypoint = join(repository, 'bin', 'frames.mjs')) {
  const child = spawn(process.execPath, [entrypoint, '--no-open', '--local', ...extra], { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return waitForHost(child, () => { child.kill('SIGTERM'); });
}
export async function waitForHost(child: ChildProcessByStdio<null, Readable, Readable>, terminate: () => void | Promise<void>) {
  let stdout = '', stderr = '';
  const ready = new Promise<string>((resolveReady, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Host did not start. ${stdout} ${stderr}`)), 12000);
    child.stdout.on('data', chunk => { stdout += chunk; const match = stdout.match(/FRAMES (http:\/\/127\.0\.0\.1:\d+\/)/); if (match) { clearTimeout(timeout); resolveReady(match[1]); } });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); if (!stdout.match(/FRAMES http:/)) reject(new Error(`Host exited ${code}: ${stderr}`)); });
  });
  const stop = async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    await terminate();
    await exited;
  };
  try { return { child, url: await ready, stop, output: () => stdout, error: () => stderr }; }
  catch (error) { await stop(); throw error; }
}
