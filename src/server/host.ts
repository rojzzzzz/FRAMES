import { tmpdir } from 'node:os';
import { access, realpath, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ProjectStore } from './store.ts';
import { removeInterruptedWrites } from './recovery.ts';
import { clientDirectory, createBoardServer } from './http.ts';
import { acquireHostLock, ANSWER_WITHIN_MS } from './host-lock.ts';
import { agentSecret } from './agent-secret.ts';
import { guideLocations, installGuides } from './guides.ts';
import { codexAgent } from './codex.ts';
import { codexInstalledApps, codexModels, codexSandboxProblem } from './codex-app-server.ts';
import { claudeConnectors, parseCodexConnectors } from './connector-discovery.ts';
import { CLAUDE_MODELS, claudeCodeAgent, findClaude } from './claude-code.ts';
import { windowsHasGitBash } from './git-bash.ts';
import { openAgentSettings, type ModelChoice } from './agent-settings.ts';
import { startFunnel } from './funnel.ts';
import { fileSink, HostLog } from './host-log.ts';
import { waitForVisualCleanup } from './agent-visual.ts';
import type { LinkFetchOptions } from './link-preview.ts';

/** Opens the user's default browser. `FRAMES_OPEN_BROWSER=0` turns that off; tests set it so a run never touches a real browser. */
export async function openBrowser(url: string, spawnProcess: typeof spawn = spawn): Promise<void> {
  if (process.env['FRAMES_OPEN_BROWSER'] === '0') return;
  const executable = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise<void>((resolve, reject) => {
    const child = spawnProcess(executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
  });
}
export async function launch(projectPath: string, options: {
  port?: number; noOpen?: boolean; share?: boolean; funnel?: typeof startFunnel;
  opener?: (url: string) => Promise<void>; warn?: (message: string) => void;
  processStartedAt?: (pid: number) => Promise<number | undefined>;
  /** How the host fetches link previews; tests point it at a server on this PC. */
  links?: LinkFetchOptions;
} = {}) {
  await access(join(clientDirectory, 'index.html')).catch(() => { throw new Error('FRAMES has not been built. Run npm ci and npm run build in the FRAMES source folder first.'); });
  const project = await realpath(projectPath);
  if (!(await stat(project)).isDirectory()) throw new Error('Choose an existing project folder.');
  const log = new HostLog(fileSink(project));
  const owned = await acquireHostLock(project, { log, ...(options.processStartedAt && { processStartedAt: options.processStartedAt }) });
  const browser = async (url: string) => {
    if (options.noOpen) return;
    try { await (options.opener ?? openBrowser)(url); }
    catch (error) { log.error('opening the browser', error); (options.warn ?? console.error)(`Could not open your browser. Open ${url}`); }
  };
  if (owned.reused) {
    const info = await (await fetch(owned.url + 'api/host', { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) })).json() as { publicUrl?: string };
    await browser(owned.url); return { url: owned.url, publicUrl: info.publicUrl, reused: true, stop: async () => {} };
  }
  let drain: (() => Promise<void>) | undefined;
  try {
    const secret = await agentSecret(project, { rotate: true });
    log.hide(secret);
    // The host owns the project now, so a half-written file belongs to a write a stopped host never finished.
    await removeInterruptedWrites(project, log);
    const store = await ProjectStore.open(project, undefined, log);
    // FRAMES's own guides for agents, installed under .frames on every start; the project's own instruction files stay as they are.
    await installGuides(store.project);
    const guides = guideLocations(store.project);
    // Open boards hear of the public link on their held poll as soon as it comes or goes.
    let publicOrigin: string | undefined;
    const sharing = {
      get publicOrigin() { return publicOrigin; },
      set publicOrigin(origin: string | undefined) { if (origin !== publicOrigin) { publicOrigin = origin; store.news.changed(); } },
    };
    // Each enabled agent reaches the board through `frames mcp`, started by the agent for its own runs.
    const boardTools = { command: process.execPath, args: [fileURLToPath(new URL('../../bin/frames.mjs', import.meta.url)), 'mcp', '--project', store.project, '--host-instance', owned.instanceId] };
    // Codex lists its models itself; ask once it answers, and again while it does not.
    let codexList: Promise<ModelChoice[]> | undefined;
    const listCodexModels = () => {
      const listed = codexList ??= codexModels({ cwd: store.project });
      void listed.then(models => { if (!models.length && codexList === listed) codexList = undefined; });
      return listed;
    };
    // The host enables agents in the browser.
    const adapter = await openAgentSettings(store.project, {
      'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => CLAUDE_MODELS, adapter: settings => claudeCodeAgent(store.project, undefined, [], boardTools, settings, guides, log, undefined, windowsHasGitBash()),
        connectors: claudeConnectors(tmpdir(), () => findClaude(log)) },
      codex: { product: 'Codex', name: 'Codex', models: listCodexModels, adapter: settings => codexAgent(store.project, undefined, [], boardTools, settings, guides),
        // Run outside the project, so the check never holds the folder open.
        check: name => codexSandboxProblem({ cwd: tmpdir(), name }),
        connectors: async () => parseCodexConnectors(await codexInstalledApps({ cwd: tmpdir() })) },
    }, log);
    const server = createBoardServer(store, owned.instanceId, clientDirectory, secret, adapter, sharing, log, options.links);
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
      await waitForVisualCleanup();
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
        log.error('sharing the board publicly', error);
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
    log.error('starting the host', error);
    await drain?.();
    await owned.release();
    throw error;
  }
}
