import { spawn } from 'node:child_process';
import type { Connector } from '../domain/connectors.ts';
import { isRecord as record } from '../domain/validation.ts';

/** The claude.ai connectors in `claude mcp list` output. Plugin and local servers are not connectors; one that is not connected is unavailable. */
export function parseClaudeConnectors(output: string): Connector[] {
  const found = new Map<string, Connector>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^claude\.ai (.+?): (\S+) - (.*)$/.exec(line.trim());
    if (!match) continue;
    const [, name, id, status] = match;
    found.set(id!, { id: id!, name: name!, available: /^[^\p{L}]*connected\b/iu.test(status!) });
  }
  return [...found.values()];
}

/** The apps in a Codex App Server `app/installed` answer, by name. */
export function parseCodexConnectors(answer: unknown): Connector[] {
  const list = record(answer) && Array.isArray(answer['apps']) ? answer['apps'] : [];
  const found = new Map<string, Connector>();
  for (const app of list) {
    if (record(app) && typeof app['id'] === 'string' && app['id'] && typeof app['runtimeName'] === 'string' && app['runtimeName']) {
      found.set(app['id'], { id: app['id'], name: app['runtimeName'], available: true });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Runs a program and gives what it printed, or rejects when it fails or outlives `timeoutMs`. */
export function printed(command: string, args: string[], cwd: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('timed out')); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { if (out.length < 1_000_000) out += chunk; });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(`exit ${code}`)); });
  });
}

export type ConnectorList = { connectors: Connector[]; problem?: string };
export interface ConnectorCache {
  /** The cached list, asking the agent when there is none, it is older than its lifetime, or `refresh` is set. Never rejects. */
  get(options?: { refresh?: boolean }): Promise<ConnectorList>;
}

/**
 * Remembers what an agent lists as its connectors, so neither the settings nor a mention waits for the agent each time.
 * One discovery runs at a time; it is abandoned after `timeoutMs`. A failure keeps the last good list.
 */
export function connectorCache(
  discover: () => Promise<Connector[]>,
  { timeoutMs, lifetimeMs = 5 * 60_000, failureLifetimeMs = 30_000, now = Date.now }: { timeoutMs: number; lifetimeMs?: number; failureLifetimeMs?: number; now?: () => number },
): ConnectorCache {
  let known: { connectors: Connector[]; at: number } | undefined;
  let failure: { list: ConnectorList; at: number } | undefined;
  let running: Promise<ConnectorList> | undefined;
  const ask = (): Promise<ConnectorList> => running ??= (async (): Promise<ConnectorList> => {
    let timer: NodeJS.Timeout | undefined;
    try {
      const connectors = await Promise.race([
        discover(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimeoutError()), timeoutMs); }),
      ]);
      known = { connectors, at: now() };
      failure = undefined;
      return { connectors };
    } catch (error) {
      const list = { connectors: known?.connectors ?? [], problem: error instanceof TimeoutError ? 'The agent did not list its connectors in time.' : 'The agent could not list its connectors.' };
      failure = { list, at: now() };
      return list;
    } finally { clearTimeout(timer); running = undefined; }
  })();
  return {
    async get({ refresh = false } = {}) {
      if (!refresh && failure && now() - failure.at < failureLifetimeMs) return failure.list;
      if (!refresh && known && !failure && now() - known.at < lifetimeMs) return { connectors: known.connectors };
      return ask();
    },
  };
}
class TimeoutError extends Error {}

/**
 * Claude Code lists its claude.ai connectors with `claude mcp list`, which checks each one and can take over ten seconds.
 * It runs outside the project, so it never starts a server the project's own `.mcp.json` defines; account connectors are not project-scoped.
 */
export const claudeConnectors = (cwd: string, claude: () => Promise<string | undefined>, timeoutMs = 35_000) => async (): Promise<Connector[]> => {
  const executable = await claude();
  if (!executable) throw new Error('Claude Code is not installed.');
  return parseClaudeConnectors(await printed(executable, ['mcp', 'list'], cwd, timeoutMs));
};
