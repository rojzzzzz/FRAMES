import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AGENT_ICONS } from '../domain/participant-icons.ts';
import { nameFormatProblem, nameKey } from '../domain/participants.ts';
import { isRecord as record } from '../domain/validation.ts';
import type { AgentAdapter } from './agent-sessions.ts';
import { writeFileAtomic } from './replace-file.ts';
import { HostLog } from './host-log.ts';
import { AgentFeedback } from './agent-feedback.ts';
import { allowedConnectors, narrowGuests, NO_CONNECTORS, readConnectorChoice, type Connector, type ConnectorChoice, type ConnectorUse, type Requester } from '../domain/connectors.ts';
import { isMentionPayload } from './mention-prompt.ts';
import { connectorCache, type ConnectorCache, type ConnectorList } from './connector-discovery.ts';

/** What an adapter reads before each turn: the host's current choices for its agent. Without a model, the agent uses its own. */
export type RunSettings = () => { model?: string | undefined; effort?: string; fast?: boolean };

/** A model the host can choose, with the reasoning levels it accepts and whether it has a fast speed. An absent option is not offered. */
export type ModelChoice = { id: string; label: string; efforts?: string[]; fast?: boolean };
/** An agent the host can enable: its product, the name it starts with, the models it accepts and how it runs. */
export type AgentKind = {
  product: string;
  name: string;
  models: () => readonly ModelChoice[] | Promise<readonly ModelChoice[]>;
  adapter: (settings: RunSettings) => AgentAdapter;
  /** Why this agent cannot work once enabled, or undefined when it can. Slow; the host's menu never waits for it. */
  check?: (name: string) => Promise<string | undefined>;
  /** The connectors this agent has, as the agent itself lists them. Slow; it runs only when the host asks for the list or a mention needs it. */
  connectors?: () => Promise<Connector[]>;
};
export type AgentCatalog = Record<string, AgentKind>;

/** The host's choice for one agent. `default` leaves the agent's own model, reasoning level or speed. */
type AgentChoice = { id: string; enabled: boolean; name: string; model: string; effort: string; speed: string; connectors: ConnectorChoice; guestConnectors: ConnectorChoice; guestWeb: boolean };
type AgentSettingsView = { agents: (AgentChoice & { product: string; models: ModelChoice[]; settingProblems?: Partial<Record<'model' | 'effort' | 'speed', string>> })[] };
export interface AgentSettingsControl {
  read(): Promise<AgentSettingsView>;
  update(input: unknown): Promise<AgentSettingsView | { problem: string }>;
  /** What stops an agent from working, if anything. Checks only agents that are on, or that the host is turning on. */
  check(id: string): Promise<{ problem?: string }>;
  /** What the agent lists as its connectors, from the cache unless `refresh` asks it again. An agent that lists none, or an unknown one, has none. */
  connectors(id: string, options?: { refresh?: boolean }): Promise<ConnectorList>;
  /** The connectors this agent may use for a request from the host or from a guest. The one place settings and mentions ask. */
  connectorsFor(id: string, requester: Requester): Promise<Connector[]>;
  /** What a mention may use outside the board, or undefined while the host's connectors for the agent are off. */
  connectorUse(id: string, requester: Requester): Promise<ConnectorUse | undefined>;
}

/** How long an agent may take to list its connectors: `claude mcp list` checks each one and takes over ten seconds. */
const CONNECTOR_TIMEOUT_MS = 40_000;
const CONNECTORS_PROBLEM = 'Choose Off, All or Choose for connectors.';

const DEFAULT_MODEL: ModelChoice = { id: 'default', label: 'Default' };
const settingsFile = (project: string) => join(project, '.frames', 'agents.json');

/**
 * The agents collaborators can mention on this project's board, as the host chose them in the browser.
 * The choice lives in `.frames/agents.json` and takes effect at once: the returned adapter lists only enabled agents
 * under their chosen names, and each run reads its agent's current model.
 */
export async function openAgentSettings(project: string, catalog: AgentCatalog, log = new HostLog()): Promise<AgentAdapter & { settings: AgentSettingsControl }> {
  const saved = await readSaved(project);
  let choices: AgentChoice[] = Object.entries(catalog).map(([id, kind]) => {
    const entry = record(saved[id]) ? saved[id] : {};
    const name = typeof entry['name'] === 'string' && !nameFormatProblem(entry['name']) ? entry['name'] : kind.name;
    return { id, enabled: entry['enabled'] === true, name, model: typeof entry['model'] === 'string' && entry['model'] ? entry['model'] : DEFAULT_MODEL.id,
      effort: typeof entry['effort'] === 'string' && entry['effort'] ? entry['effort'] : 'default', speed: entry['speed'] === 'fast' ? 'fast' : 'default',
      ...savedConnectors(entry), guestWeb: entry['guestWeb'] === true };
  });

  const choice = (id: string) => choices.find(item => item.id === id)!;
  const reported = new Map<string, { choice: string; problems: ReturnType<AgentFeedback['settingProblems']> }>();
  const signature = ({ model, effort, speed }: AgentChoice) => JSON.stringify({ model, effort, speed });
  const adapters = new Map(Object.entries(catalog).map(([id, kind]) => [id, kind.adapter(() => {
    const { model, effort, speed } = choice(id);
    return { ...(model === DEFAULT_MODEL.id ? {} : { model }), ...(effort === 'default' ? {} : { effort }), ...(speed === 'fast' ? { fast: true } : {}) };
  })]));
  const kindOf = (id: string): AgentKind => {
    const kind = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
    if (!kind) throw new Error(`Unknown agent kind: ${id}.`);
    return kind;
  };
  const models = async (id: string): Promise<ModelChoice[]> => {
    const kind = kindOf(id);
    const listed = await Promise.resolve().then(() => kind.models()).catch((error: unknown) => { log.error(`listing the models of ${kind.name}`, error, { opaque: true }); return []; });
    const all = [listed.find(model => model.id === DEFAULT_MODEL.id) ?? DEFAULT_MODEL, ...listed.filter(model => model.id !== DEFAULT_MODEL.id)];
    // A saved model the agent no longer lists stays selectable, so reading the settings never changes them.
    const current = choice(id).model;
    return all.some(model => model.id === current) ? all : [...all, { id: current, label: current }];
  };
  const caches = new Map<string, ConnectorCache>();
  const connectors = async (id: string, options?: { refresh?: boolean }): Promise<ConnectorList> => {
    const discover = Object.hasOwn(catalog, id) ? catalog[id]?.connectors : undefined;
    if (!discover) return { connectors: [] };
    let cache = caches.get(id);
    if (!cache) caches.set(id, cache = connectorCache(discover, { timeoutMs: CONNECTOR_TIMEOUT_MS }));
    return cache.get(options);
  };
  const connectorUse = async (id: string, requester: Requester): Promise<ConnectorUse | undefined> => {
    const switches = () => choices.find(candidate => candidate.id === id);
    if (!switches() || switches()!.connectors.mode === 'off') return undefined;
    const closed = (item: AgentChoice | undefined) => !item || item.connectors.mode === 'off' || (requester === 'guest' && item.guestConnectors.mode === 'off');
    // Nothing is asked of the agent while the switches allow nothing.
    if (closed(switches())) return { requester, allowed: [], denied: [] };
    const found = (await connectors(id)).connectors;
    // Discovery can take a while, so the switches are read again once it ends.
    const item = switches();
    if (closed(item)) return item?.connectors.mode === 'off' ? undefined : { requester, allowed: [], denied: [] };
    const allowed = allowedConnectors({ host: item!.connectors, guests: item!.guestConnectors }, found, requester);
    return { requester, allowed, denied: found.filter(connector => !allowed.includes(connector)) };
  };
  const read = async (): Promise<AgentSettingsView> => ({
    agents: await Promise.all(choices.map(async item => {
      const latest = reported.get(item.id);
      return { ...item, product: kindOf(item.id).product, models: await models(item.id),
        ...(latest?.choice === signature(item) && Object.keys(latest.problems).length ? { settingProblems: latest.problems } : {}) };
    })),
  });
  let pending: Promise<unknown> = Promise.resolve();
  const check = async (id: string): Promise<{ problem?: string }> => {
    const kind = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
    const problem = await Promise.resolve().then(() => kind?.check?.(choice(id).name)).catch((error: unknown) => { log.error(`checking ${kind?.name ?? id}`, error, { opaque: true }); return undefined; });
    return problem ? { problem } : {};
  };
  // An agent already on at startup is checked at once, so its answer is ready when the host opens the menu.
  for (const item of choices) if (item.enabled) void check(item.id);

  return {
    get agents() { return choices.filter(item => item.enabled).map(item => item.name); },
    agentIcon: name => AGENT_ICONS[choices.find(item => nameKey(item.name) === nameKey(name))?.id ?? ''],
    async open(binding) {
      const bindingName = nameKey(binding.name);
      const enabledChoice = () => choices.find(item => item.enabled && nameKey(item.name) === bindingName);
      const first = enabledChoice();
      if (!first) throw new Error(`No agent named ${binding.name} is enabled.`);
      const open = (item: AgentChoice) => adapters.get(item.id)!.open({ ...binding, name: item.name });
      let opened = { choice: first, session: await open(first) };
      return { async run(payload, context) {
        // A saved name can change spelling or move to another product while the board session is open.
        const enabled = enabledChoice() ?? opened.choice;
        if (enabled.id !== opened.choice.id || enabled.name !== opened.choice.name) {
          opened = { choice: enabled, session: await open(enabled) };
        }
        const session = opened.session;
        const current = signature(choice(enabled.id));
        const feedback = new AgentFeedback(context.run);
        // Only a mention uses connectors; the smoke tests and a board with connectors off ask nothing of the agent.
        const mention = isMentionPayload(payload);
        const connectors = mention ? await connectorUse(enabled.id, context.requester ?? 'guest') : undefined;
        // Read last, so the switch as it is when the agent is launched decides.
        const web = context.requester === 'host' || choice(enabled.id).guestWeb;
        const peers = mention ? choices.filter(item => item.enabled && item.id !== enabled.id).map(item => ({
          name: context.nameOnBoard?.(item.name) ?? item.name,
          imageGeneration: adapters.get(item.id)?.imageGeneration === true,
        })) : undefined;
        const outcome = await session.run(payload, { ...context, run: feedback.run, web, ...(connectors ? { connectors } : {}), ...(peers?.length ? { peers } : {}) });
        const problems = feedback.settingProblems();
        reported.set(enabled.id, { choice: current, problems });
        const warnings = Object.values(problems).join('\n');
        return warnings ? { ...outcome, explanation: `${outcome.explanation}\n\n${warnings}` } : outcome;
      } };
    },
    settings: {
      read,
      check: id => check(id),
      connectors,
      connectorsFor: async (id, requester) => (await connectorUse(id, requester))?.allowed ?? [],
      connectorUse,
      update(input) {
        const next = pending.then(async () => {
          if (!record(input) || !Array.isArray(input['agents'])) return { problem: 'Send the agents to change.' };
          const changed = choices.map(item => ({ ...item }));
          for (const entry of input['agents'] as unknown[]) {
            const target = record(entry) && typeof entry['id'] === 'string' && Object.hasOwn(catalog, entry['id']) ? changed.find(item => item.id === entry['id']) : undefined;
            if (!record(entry) || !target) return { problem: 'Choose one of the listed agents.' };
            if (typeof entry['enabled'] !== 'boolean') return { problem: 'Turn each agent on or off.' };
            const problem = nameFormatProblem(entry['name']);
            if (problem || typeof entry['name'] !== 'string') return { problem: problem ?? 'Enter a name.' };
            if (typeof entry['model'] !== 'string' || !(await models(target.id)).some(model => model.id === entry['model'])) {
              return { problem: `Choose a model for ${entry['name']}.` };
            }
            const accepted = (await models(target.id)).find(model => model.id === entry['model'])!;
            // Reasoning and speed follow the model: left out they stay when the model accepts them, and reset when it does not.
            const effort = entry['effort'] ?? (accepted.efforts?.includes(target.effort) ? target.effort : 'default');
            if (effort !== 'default' && (typeof effort !== 'string' || !accepted.efforts?.includes(effort))) return { problem: `Choose a reasoning level for ${entry['name']}.` };
            const speed = entry['speed'] ?? (accepted.fast ? target.speed : 'default');
            if (speed !== 'default' && speed !== 'fast') return { problem: 'Choose a speed.' };
            if (speed === 'fast' && !accepted.fast) return { problem: `${entry['name']} does not offer a fast speed.` };
            const general = 'connectors' in entry ? readConnectorChoice(entry['connectors']) : target.connectors;
            const guests = 'guestConnectors' in entry ? readConnectorChoice(entry['guestConnectors']) : target.guestConnectors;
            if (!general || !guests) return { problem: CONNECTORS_PROBLEM };
            const guestWeb = 'guestWeb' in entry ? entry['guestWeb'] : target.guestWeb;
            if (typeof guestWeb !== 'boolean') return { problem: 'Turn web for guests on or off.' };
            Object.assign(target, { enabled: entry['enabled'], name: entry['name'], model: entry['model'], effort, speed, connectors: general, guestConnectors: narrowGuests(general, guests), guestWeb });
          }
          if (new Set(changed.map(item => nameKey(item.name))).size !== changed.length) return { problem: 'Give each agent a different name.' };
          await save(project, changed);
          choices = changed;
          return read();
        });
        pending = next.catch(() => { /* The caller awaits `next` and sees its error; this chain only orders the next write. */ });
        return next;
      },
    },
  };
}

/** The connector switches an agent's entry saved; a missing or unreadable choice is Off, and guests never keep more than the host allows. */
function savedConnectors(entry: Record<string, unknown>): Pick<AgentChoice, 'connectors' | 'guestConnectors'> {
  const connectors = readConnectorChoice(entry['connectors']) ?? NO_CONNECTORS;
  return { connectors, guestConnectors: narrowGuests(connectors, readConnectorChoice(entry['guestConnectors']) ?? NO_CONNECTORS) };
}

async function readSaved(project: string): Promise<Record<string, unknown>> {
  try {
    const saved: unknown = JSON.parse(await readFile(settingsFile(project), 'utf8'));
    return record(saved) && record(saved['agents']) ? saved['agents'] : {};
  } catch (error) {
    // A missing or unreadable file starts with every agent off, the safe choice.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

async function save(project: string, choices: AgentChoice[]) {
  await mkdir(join(project, '.frames'), { recursive: true });
  const agents = Object.fromEntries(choices.map(({ id, enabled, name, model, effort, speed, connectors, guestConnectors, guestWeb }) =>
    [id, { enabled, name, model, effort, speed, connectors, guestConnectors, guestWeb }]));
  await writeFileAtomic(settingsFile(project), JSON.stringify({ version: 1, agents }, null, 2) + '\n');
}
