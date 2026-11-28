import { access, mkdir, open, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { ProjectStore } from './store.ts';
import { clientDirectory, createBoardServer } from './http.ts';

type Lock = { pid: number; instanceId: string; url?: string };
function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}
function localURL(value: string): boolean {
  try { const u = new URL(value); return u.protocol === 'http:' && u.hostname === '127.0.0.1' && !!u.port && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash; } catch { return false; }
}
async function acquire(project: string): Promise<{ file: string; lock: Lock; reused?: string }> {
  const folder = join(project, '.frames'); await mkdir(folder, { recursive: true });
  const file = join(folder, 'server.lock'), lock: Lock = { pid: process.pid, instanceId: randomUUID() };
  for (let attempt = 0; attempt < 35; attempt++) {
    try {
      const handle = await open(file, 'wx');
      try { await handle.writeFile(JSON.stringify(lock)); } finally { await handle.close(); }
      return { file, lock };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    try {
      const source = await readFile(file, 'utf8'), existing: Lock = JSON.parse(source);
      if (Number.isSafeInteger(existing.pid) && existing.pid > 0 && typeof existing.instanceId === 'string') {
        if (!alive(existing.pid)) {
          if (await readFile(file, 'utf8') === source) await unlink(file);
          continue;
        }
        if (existing.url && localURL(existing.url)) {
          try {
            const response = await fetch(new URL('api/host', existing.url), { signal: AbortSignal.timeout(400) });
            const host = await response.json() as { app?: unknown; instanceId?: unknown } | null;
            if (host?.app === 'frames' && host.instanceId === existing.instanceId) return { file, lock: existing, reused: existing.url };
          } catch { /* A live process may still be starting. */ }
        }
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    await delay(100);
  }
  throw new Error('This project already has a FRAMES host starting or running. Retry shortly. If no host is running, remove .frames/server.lock and start again.');
}
async function release(file: string, instanceId: string) {
  try { if ((JSON.parse(await readFile(file, 'utf8')) as Lock).instanceId === instanceId) await unlink(file); } catch { /* A terminated host can leave a stale lock, reclaimed on next launch. */ }
}
export async function openBrowser(url: string): Promise<void> {
  const executable = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
  });
}
export async function launch(projectPath: string, options: { port?: number; noOpen?: boolean; opener?: (url: string) => Promise<void>; warn?: (message: string) => void } = {}) {
  await access(join(clientDirectory, 'index.html')).catch(() => { throw new Error('FRAMES has not been built. Run npm ci and npm run build in the FRAMES source folder first.'); });
  const project = await realpath(projectPath);
  if (!(await stat(project)).isDirectory()) throw new Error('Choose an existing project folder.');
  const owned = await acquire(project);
  const browser = async (url: string) => {
    if (options.noOpen) return;
    try { await (options.opener ?? openBrowser)(url); }
    catch { (options.warn ?? console.error)(`Could not open your browser. Open ${url}`); }
  };
  if (owned.reused) { await browser(owned.reused); return { url: owned.reused, reused: true, stop: async () => {} }; }
  let server: ReturnType<typeof createBoardServer> | undefined;
  try {
    const store = await ProjectStore.open(project);
    server = createBoardServer(store, owned.lock.instanceId);
    server.listen(options.port ?? 0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('FRAMES could not start its local server.');
    const url = `http://127.0.0.1:${address.port}/`;
    await writeFile(owned.file, JSON.stringify({ ...owned.lock, url }));
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= (async () => {
      const closed = once(server!, 'close'); server!.close(); await store.idle(); server!.closeAllConnections(); await closed;
      await release(owned.file, owned.lock.instanceId);
    })();
    await browser(url); return { url, reused: false, stop };
  } catch (error) {
    server?.close(); server?.closeAllConnections(); await release(owned.file, owned.lock.instanceId); throw error;
  }
}
