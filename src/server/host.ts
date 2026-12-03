import { access, realpath, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ProjectStore } from './store.ts';
import { clientDirectory, createBoardServer } from './http.ts';
import { acquireHostLock } from './host-lock.ts';
import { agentSecret } from './agent-secret.ts';
import { codexAgent } from './codex.ts';
import { claudeCodeAgent } from './claude-code.ts';
import { connectAgents, type AgentAdapter } from './agent-sessions.ts';
import { startFunnel } from './funnel.ts';

export async function openBrowser(url: string): Promise<void> {
  const executable = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
  });
}
export async function launch(projectPath: string, options: { port?: number; noOpen?: boolean; share?: boolean; claudeCode?: boolean; codex?: boolean; funnel?: typeof startFunnel; opener?: (url: string) => Promise<void>; warn?: (message: string) => void } = {}) {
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
  if (owned.reused) {
    const info = await (await fetch(owned.url + 'api/host', { signal: AbortSignal.timeout(2000) })).json() as { publicUrl?: string };
    await browser(owned.url); return { url: owned.url, publicUrl: info.publicUrl, reused: true, stop: async () => {} };
  }
  let drain: (() => Promise<void>) | undefined;
  try {
    const store = await ProjectStore.open(project);
    const sharing: { publicOrigin?: string } = {};
    // Each enabled agent reaches the board through `frames mcp`, started by the agent for its own runs.
    const boardTools = { command: process.execPath, args: [fileURLToPath(new URL('../../bin/frames.mjs', import.meta.url)), 'mcp', '--project', store.project] };
    const agents: Record<string, AgentAdapter> = {};
    if (options.claudeCode) agents['Claude Code'] = claudeCodeAgent(store.project, undefined, [], boardTools);
    if (options.codex) agents.Codex = codexAgent(store.project, undefined, [], boardTools);
    const adapter = Object.keys(agents).length ? connectAgents(agents) : undefined;
    const server = createBoardServer(store, owned.instanceId, clientDirectory, secret, adapter, sharing);
    server.listen(options.port ?? 0, '127.0.0.1'); await once(server, 'listening');
    await server.agentsConnected();
    const drainServer = async () => {
      const closed = once(server, 'close');
      server.close();
      await store.idle();
      server.closeAllConnections();
      await closed;
      await server.idleAgentTasks();
      await store.idle();
    };
    drain = drainServer;
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('FRAMES could not start its local server.');
    const url = `http://127.0.0.1:${address.port}/`;
    await owned.ready(url);
    let funnel: Awaited<ReturnType<typeof startFunnel>> | undefined;
    let stopping: Promise<void> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let connecting: Promise<void> | undefined;
    let attempted = false;
    const connect = async () => {
      const recovery = attempted; attempted = true;
      try {
        funnel = await (options.funnel ?? startFunnel)(url, sharing);
        if (recovery) (options.warn ?? console.error)(`Share ${funnel.publicUrl}`);
        void funnel.closed.then(() => {
          if (stopping) return;
          (options.warn ?? console.error)('Public sharing disconnected. FRAMES will retry automatically.');
          retry = setTimeout(() => { connecting = connect(); }, 3000);
        });
      } catch (error) {
        (options.warn ?? console.error)(`Public sharing unavailable. ${(error as Error).message}`);
        if (!stopping) retry = setTimeout(() => { connecting = connect(); }, 10000);
      }
    };
    if (options.share) {
      connecting = connect(); await connecting;
    }
    const stop = () => stopping ??= (async () => {
      clearTimeout(retry);
      await connecting;
      await funnel?.stop();
      await drainServer();
      await owned.release();
    })();
    await browser(url); return { url, publicUrl: funnel?.publicUrl, reused: false, stop };
  } catch (error) {
    await drain?.();
    await owned.release();
    throw error;
  }
}
