import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord as record } from '../domain/validation.ts';
import type { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';

/**
 * The native session an agent product keeps for one agent on this board: Claude Code's session ID, Codex's thread ID.
 * `policy` names the connectors the session's last turn could use, so a session is resumed only for requests that allow the same.
 * `tokens` are Codex's running totals, so a resumed thread reports only the new turn's usage.
 */
export type Binding = { product: string; id: string; policy: string; tokens?: Record<string, number> };

/** Whose requests a session serves: the host's, a guest's with the web, or a guest's without it. */
export type Lane = 'host' | 'guest' | 'offline';

/**
 * The name a session is kept under. Each lane has its own, so a guest's words are never in the memory of the host's session.
 * A session kept under the agent's id alone may hold them, so none is resumed.
 */
export const sessionKey = (agentId: string, lane: Lane) => `${agentId}:${lane}`;

const numbers = (value: unknown): Record<string, number> | undefined => {
  if (!record(value)) return undefined;
  const entries = Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]));
  return Object.fromEntries(entries);
};

/**
 * Which native session each agent had, in `.frames/recovery/sessions.json`, so a restarted host reconnects each agent to the session
 * its product keeps (`--resume`, `thread/resume`) instead of starting over. The session itself, its transcript and its own copy of
 * the conversation stay with the agent product; this file holds the way back to it and nothing else.
 */
export class AgentBindings {
  private writes: Promise<void> = Promise.resolve();

  constructor(private readonly project: string, private readonly log?: HostLog) {}

  private get file() { return join(this.project, '.frames', 'recovery', 'sessions.json'); }

  private async read(): Promise<Record<string, Binding>> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.log?.error('reading the agent sessions', error);
      return {};
    }
    try {
      const saved: unknown = JSON.parse(text);
      const found = record(saved) && saved['version'] === 1 && record(saved['bindings']) ? saved['bindings'] : {};
      const bindings: Record<string, Binding> = {};
      for (const [agent, value] of Object.entries(found)) {
        if (!record(value) || typeof value['product'] !== 'string' || typeof value['id'] !== 'string' || typeof value['policy'] !== 'string') continue;
        const tokens = numbers(value['tokens']);
        bindings[agent] = { product: value['product'], id: value['id'], policy: value['policy'], ...(tokens ? { tokens } : {}) };
      }
      return bindings;
    } catch (error) { this.log?.error('reading the agent sessions', error); return {}; }
  }

  /** The session `product` kept for `agentId`, or nothing when it has none or the file holds another product's. */
  async get(agentId: string, product: string): Promise<Binding | undefined> {
    await this.writes;
    const binding = (await this.read())[agentId];
    return binding?.product === product ? binding : undefined;
  }

  /** Remembers the session, or forgets it with `undefined`. A failure is logged: the turn it follows has already happened. */
  set(agentId: string, binding: Binding | undefined): Promise<void> {
    const done = this.writes.then(async () => {
      const bindings = await this.read();
      if (binding) bindings[agentId] = binding; else delete bindings[agentId];
      await mkdir(join(this.file, '..'), { recursive: true });
      await writeFileAtomic(this.file, JSON.stringify({ version: 1, bindings }, null, 2) + '\n');
    }).catch((error: unknown) => { this.log?.error('saving the agent sessions', error); });
    this.writes = done;
    return done;
  }
}
