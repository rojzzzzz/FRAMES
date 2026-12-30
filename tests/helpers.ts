import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import type { Readable, Writable } from 'node:stream';
import type { NewObject } from '../src/domain/board';
import type { createBoardServer } from '../src/server/http';

/** The header the host's own page sends, for a server made in this process or a credential from `launch`. */
export function hostHeaders(host: ReturnType<typeof createBoardServer> | string) {
  return { 'X-Frames-Host': typeof host === 'string' ? host : host.hostCredential };
}

/** What the board page does with a host link: trades its one-time code for the host credential. */
async function tradeHostLink(link: string): Promise<string> {
  const response = await fetch(new URL('api/host-session', link), { method: 'POST', headers: { 'X-Frames-Link': new URL(link).hash.slice('#host='.length) } });
  if (!response.ok) throw new Error(`The host link was refused: ${response.status}`);
  return (await response.json() as { credential: string }).credential;
}

const SPARE_LINKS = 6;
export const repository = fileURLToPath(new URL('../', import.meta.url));
const temporaryRoot = resolve(repository, '.scratch', 'product-tests');
export async function project(prefix = 'Project café ') { await mkdir(temporaryRoot, { recursive: true }); return mkdtemp(join(temporaryRoot, prefix)); }
export async function cleanup(path: string) {
  const target = resolve(path);
  if (!target.startsWith(temporaryRoot + sep)) throw new Error('Test cleanup must stay inside the test workspace.');
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
export function object(id: string = crypto.randomUUID(), type: NewObject['type'] = 'note'): NewObject {
  return { id, type, content: { text: 'Original · 日本語' }, geometry: { x: 100, y: 100, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } };
}
export async function startHost(folder: string, extra: string[] = [], entrypoint = join(repository, 'bin', 'frames.mjs')) {
  const child = spawn(process.execPath, [entrypoint, '--no-open', '--local', ...extra], { cwd: folder, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  return waitForHost(child, () => { child.kill('SIGTERM'); });
}
export async function waitForHost(child: ChildProcessByStdio<Writable, Readable, Readable>, terminate: () => void | Promise<void>) {
  let stdout = '', stderr = '';
  const ready = new Promise<string>((resolveReady, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Host did not start. ${stdout} ${stderr}`)), 12000);
    child.stdout.on('data', chunk => { stdout += chunk; const match = stdout.match(/FRAMES (http:\/\/127\.0\.0\.1:\d+\/\S*)(?=[ \r\n])/); if (match) { clearTimeout(timeout); resolveReady(must(match[1], 'match[1]')); } });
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
  // A host link works once and a spec opens the board many times, so a few are asked for ahead, as the host would with Enter.
  const links: string[] = [];
  let read = 0;
  const readLinks = () => {
    const printed = [...stdout.matchAll(/FRAMES (http:\/\/127\.0\.0\.1:\d+\/#host=[A-Za-z0-9_-]+)\r?\n/g)].map(match => match[1]!);
    links.push(...printed.slice(read));
    read = printed.length;
  };
  child.stdin.on('error', () => { /* The host stopped; there is nothing left to ask it. */ });
  try {
    const first = await ready;
    // A launcher that found a running host prints its address only: the links are that host's to make.
    const owns = !stdout.includes('(already running)');
    // Refuses a host of its own that printed no link.
    const credential = owns ? await tradeHostLink(first) : '';
    if (owns) {
      read = 1;
      child.stdout.on('data', readLinks);
      child.stdin.write('\n'.repeat(SPARE_LINKS));
    }
    const deadline = Date.now() + 12_000;
    while (owns && links.length < SPARE_LINKS) {
      if (Date.now() > deadline) throw new Error(`The host printed no new links. ${stdout} ${stderr}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return { child, url: new URL('/', first).href, headers: hostHeaders(credential), stop, output: () => stdout, error: () => stderr,
      /** A host link nothing has opened yet, new each time it is read. */
      get browserUrl() {
        if (!owns) return first;
        const link = links.shift();
        if (!link) throw new Error('This test opened host links faster than the host printed them. Raise SPARE_LINKS.');
        child.stdin.write('\n');
        return link;
      } };
  }
  catch (error) { await stop(); throw error; }
}
/** Turns agents on the way the host menu does: in the project's saved agent settings, before the host starts. */
export async function enableAgents(folder: string, ...ids: ('claude-code' | 'codex')[]) {
  await mkdir(join(folder, '.frames'), { recursive: true });
  await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: Object.fromEntries(ids.map(id => [id, { enabled: true }])) }));
}

/** Require a test fixture or result without hiding a missing value from the assertion. */
export function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Expected ${what} to be defined`);
  return value;
}
