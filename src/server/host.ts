import { access, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ProjectStore } from './store.ts';
import { clientDirectory, createBoardServer } from './http.ts';
import { acquireHostLock } from './host-lock.ts';
import { agentSecret } from './agent-secret.ts';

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
  const secret = await agentSecret(project);
  const owned = await acquireHostLock(project);
  const browser = async (url: string) => {
    if (options.noOpen) return;
    try { await (options.opener ?? openBrowser)(url); }
    catch { (options.warn ?? console.error)(`Could not open your browser. Open ${url}`); }
  };
  if (owned.reused) { await browser(owned.url); return { url: owned.url, reused: true, stop: async () => {} }; }
  let drain: (() => Promise<void>) | undefined;
  try {
    const store = await ProjectStore.open(project);
    const server = createBoardServer(store, owned.instanceId, clientDirectory, secret);
    server.listen(options.port ?? 0, '127.0.0.1'); await once(server, 'listening');
    const drainServer = async () => {
      const closed = once(server, 'close');
      server.close();
      await store.idle();
      server.closeAllConnections();
      await closed;
      await store.idle();
    };
    drain = drainServer;
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('FRAMES could not start its local server.');
    const url = `http://127.0.0.1:${address.port}/`;
    await owned.ready(url);
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= (async () => {
      await drainServer();
      await owned.release();
    })();
    await browser(url); return { url, reused: false, stop };
  } catch (error) {
    await drain?.();
    await owned.release();
    throw error;
  }
}
