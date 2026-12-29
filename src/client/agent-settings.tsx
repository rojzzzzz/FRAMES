import { boardFetch } from './host-access';
import { useEffect, useRef, useState } from 'react';
import type { Board } from '../domain/board';
import { MAX_NAME_LENGTH, nameFormatProblem, sameName } from '../domain/participants';
import { ParticipantIcon } from './participant-icon';
import { narrowGuests, type Connector, type ConnectorChoice, type ConnectorMode } from '../domain/connectors';
import { Segmented, Switch } from './preferences-panel';

/** One agent as the host sets it up: whether collaborators can mention it, under which name, and with which model. */
export type AgentSetting = { id: string; product: string; enabled: boolean; name: string; model: string; effort: string; speed: string; connectors: ConnectorChoice; guestConnectors: ConnectorChoice; guestWeb: boolean; settingProblems?: Partial<Record<'model' | 'effort' | 'speed', string>>; models: { id: string; label: string; efforts?: string[]; fast?: boolean }[] };

/** The host's agent settings: undefined while they load, null when they cannot be read. Guests never load them. */
export function useAgentSettings(host: boolean) {
  const [agents, setAgents] = useState<AgentSetting[] | null>();
  useEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    boardFetch('/api/agent-settings', { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(response.statusText);
      setAgents((await response.json() as { agents: AgentSetting[] }).agents);
    }).catch(() => { if (!controller.signal.aborted) setAgents(null); });
    return () => controller.abort();
  }, [host]);
  return [agents, setAgents] as const;
}

/** Why the host cannot save these agents yet, or undefined when they can. */
export function agentsProblem(agents: readonly AgentSetting[]): string | undefined {
  const names = agents.map(agent => agent.name.trim());
  for (const name of names) {
    const problem = nameFormatProblem(name);
    if (problem) return problem;
  }
  if (names.some((name, i) => names.slice(0, i).some(other => sameName(name, other)))) return 'Give each agent a different name.';
}

/** Saves the host's choice; mentions follow it at once. Rejects with the host's reason when it refuses. */
export async function saveAgentSettings(boardId: string, agents: readonly AgentSetting[]): Promise<AgentSetting[]> {
  const response = await boardFetch('/api/agent-settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId },
    body: JSON.stringify({ agents: agents.map(({ id, enabled, name, model, effort, speed, connectors, guestConnectors, guestWeb }) =>
      ({ id, enabled, name: name.trim(), model, effort, speed, connectors, guestConnectors, guestWeb })) }),
  });
  const reply = await response.json().catch(() => ({})) as { agents?: AgentSetting[]; error?: string };
  if (!response.ok || !reply.agents) throw new Error(reply.error ?? 'Could not save the agents. Try again.');
  return reply.agents;
}

/** Why each enabled agent cannot work, by agent id. An agent is checked when it is on and shown nothing while the check runs. */
function useAgentProblems(boardId: string, agents: readonly AgentSetting[]) {
  const [problems, setProblems] = useState<Record<string, string>>({});
  const on = agents.filter(agent => agent.enabled).map(agent => agent.id).join();
  useEffect(() => {
    const controller = new AbortController();
    setProblems(known => Object.fromEntries(Object.entries(known).filter(([id]) => on.split(',').includes(id))));
    for (const id of on.split(',').filter(Boolean)) {
      boardFetch('/api/agent-settings/check?agent=' + encodeURIComponent(id), { cache: 'no-store', headers: { 'X-Frames-Board': boardId }, signal: controller.signal })
        .then(async response => (response.ok ? await response.json() : {}) as { problem?: string })
        .then(({ problem }) => { if (problem) setProblems(known => ({ ...known, [id]: problem })); })
        .catch(() => { /* A failed or aborted check leaves the problem unset. */ });
    }
    return () => controller.abort();
  }, [boardId, on]);
  return problems;
}

/** What the agent lists as its connectors, loaded only while `wanted`; `refresh` asks the agent again. */
function useConnectors(boardId: string, agentId: string, wanted: boolean) {
  const [list, setList] = useState<{ connectors: Connector[]; problem?: string } | undefined>();
  const [round, setRound] = useState(0);
  const forced = useRef(false);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const refresh = forced.current;
    forced.current = false;
    boardFetch(`/api/agent-settings/connectors?agent=${encodeURIComponent(agentId)}${refresh ? '&refresh=1' : ''}`, { cache: 'no-store', headers: { 'X-Frames-Board': boardId }, signal: controller.signal })
      .then(async response => (response.ok ? await response.json() : { connectors: [], problem: 'Could not list the connectors.' }) as { connectors: Connector[]; problem?: string })
      .then(setList)
      .catch(() => { if (!controller.signal.aborted) setList({ connectors: [], problem: 'Could not list the connectors.' }); });
    return () => controller.abort();
  }, [boardId, agentId, wanted, round]);
  return { list, refresh: () => { forced.current = true; setList(undefined); setRound(count => count + 1); } };
}

const CONNECTOR_MODES: [ConnectorMode, string][] = [['off', 'Off'], ['all', 'All'], ['choose', 'Choose']];

/** The two connector switches of one agent, each with its own list of boxes under Choose. Guests are offered only what the general switch allows. */
function ConnectorOptions({ boardId, agent, disabled, onChange }: { boardId: string; agent: AgentSetting; disabled: boolean; onChange: (change: Pick<AgentSetting, 'connectors' | 'guestConnectors'>) => void }) {
  const acceptsGuests = agent.id !== 'codex';
  const choosing = agent.connectors.mode === 'choose' || (acceptsGuests && agent.guestConnectors.mode === 'choose');
  const { list, refresh } = useConnectors(boardId, agent.id, agent.enabled && choosing);
  const set = (connectors: ConnectorChoice, guests: ConnectorChoice) => onChange({ connectors, guestConnectors: narrowGuests(connectors, guests) });
  const general = agent.connectors;
  const offered = (list?.connectors ?? []).filter(connector => connector.available && (general.mode === 'all' || general.ids.includes(connector.id)));
  return <>
    <div className="agent-option"><span>Connectors</span>
      <Segmented label="Connectors" options={CONNECTOR_MODES} value={general.mode} disabled={disabled}
        onChange={mode => set({ mode, ids: general.ids }, agent.guestConnectors)}/>
    </div>
    {general.mode === 'choose' && <ConnectorBoxes label="Choose connectors" list={list} connectors={list?.connectors ?? []} chosen={general.ids} disabled={disabled} onRefresh={refresh}
      onChange={ids => set({ mode: 'choose', ids }, agent.guestConnectors)}/>}
    {acceptsGuests && <>
      <div className="agent-option"><span>Guests</span>
        <Segmented label="Guests" options={CONNECTOR_MODES} value={agent.guestConnectors.mode} disabled={disabled || general.mode === 'off'}
          onChange={mode => set(general, { mode, ids: agent.guestConnectors.ids })}/>
      </div>
      {agent.guestConnectors.mode === 'choose' && <ConnectorBoxes label="Choose guest connectors" list={list} connectors={offered} chosen={agent.guestConnectors.ids} disabled={disabled}
        onChange={ids => set(general, { mode: 'choose', ids })}/>}
    </>}
  </>;
}

function ConnectorBoxes({ label, list, connectors, chosen, disabled, onChange, onRefresh }: {
  label: string; list: { connectors: Connector[]; problem?: string } | undefined; connectors: readonly Connector[]; chosen: readonly string[]; disabled: boolean;
  onChange: (ids: string[]) => void; onRefresh?: () => void;
}) {
  return <fieldset className="connector-list" aria-label={label} aria-busy={!list}>
    {!list && <p>Loading…</p>}
    {list?.problem && <p role="alert">{list.problem}</p>}
    {list && !connectors.length && !list.problem && <p>No connectors</p>}
    {connectors.map(connector => <label key={connector.id} data-unavailable={!connector.available}>
      <input type="checkbox" checked={chosen.includes(connector.id)} disabled={disabled || (!connector.available && !chosen.includes(connector.id))}
        onChange={e => onChange(e.target.checked ? [...chosen, connector.id] : chosen.filter(id => id !== connector.id))}/>
      <span>{connector.name}</span>{!connector.available && <em>Unavailable</em>}
    </label>)}
    {onRefresh && <button type="button" className="connector-refresh" disabled={disabled || !list} onClick={onRefresh}>Refresh</button>}
  </fieldset>;
}

/** A tile per agent: its icon on the board, its @name, whether it is on, and how it runs. A disabled agent's settings rest. */
export function AgentTiles({ board, agents, busy, onChange }: { board: Board; agents: readonly AgentSetting[]; busy: boolean; onChange: (agents: AgentSetting[]) => void }) {
  const problems = useAgentProblems(board.id, agents);
  return <div className="agent-tiles">{agents.map(agent => {
    const update = (change: Partial<AgentSetting>) => onChange(agents.map(item => item.id === agent.id ? { ...item, ...change, ...('model' in change || 'effort' in change || 'speed' in change ? { settingProblems: {} } : {}) } : item));
    const chosen = agent.models.find(model => model.id === agent.model);
    const member = Object.values(board.participants).find(actor => actor.kind === 'agent' && sameName(actor.name, agent.name.trim()));
    return <div key={agent.id} className="agent-tile" role="group" aria-label={agent.product} data-enabled={agent.enabled}>
      <div className="agent-top">
        <ParticipantIcon actor={member ?? { id: agent.id, name: agent.name || agent.product, kind: 'agent' }}/>
        <label className="agent-handle"><span aria-hidden="true">@</span>
          <input aria-label={`${agent.product} name`} value={agent.name} maxLength={MAX_NAME_LENGTH} spellCheck={false} readOnly={busy} onChange={e => update({ name: e.target.value })}/>
        </label>
        <Switch label={`Enable ${agent.product}`} checked={agent.enabled} disabled={busy} onChange={enabled => update({ enabled })}/>
      </div>
      {agent.enabled && problems[agent.id] && <p className="agent-problem" role="alert">{problems[agent.id]}</p>}
      <Option label="Model" problem={agent.settingProblems?.model} value={agent.model} disabled={!agent.enabled || busy} choices={agent.models}
        onChange={model => {
          // Reasoning and speed stay only where the new model accepts them.
          const next = agent.models.find(item => item.id === model);
          update({ model, effort: next?.efforts?.includes(agent.effort) ? agent.effort : 'default', speed: next?.fast ? agent.speed : 'default' });
        }}/>
      {/* Only what the chosen model accepts is offered. */}
      {chosen?.efforts && <Option label="Reasoning" problem={agent.settingProblems?.effort} value={agent.effort} disabled={!agent.enabled || busy}
        choices={[{ id: 'default', label: 'Default' }, ...chosen.efforts.map(id => ({ id, label: EFFORT_LABELS[id] ?? id }))]} onChange={effort => update({ effort })}/>}
      {chosen?.fast && <Option label="Speed" problem={agent.settingProblems?.speed} value={agent.speed} disabled={!agent.enabled || busy}
        choices={[{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }]} onChange={speed => update({ speed })}/>}
      <ConnectorOptions boardId={board.id} agent={agent} disabled={!agent.enabled || busy} onChange={update}/>
      {agent.id !== 'codex' && <div className="agent-option"><span>Web for guests</span>
        <Switch label="Web for guests" checked={agent.guestWeb} disabled={!agent.enabled || busy} onChange={guestWeb => update({ guestWeb })}/>
      </div>}
    </div>;
  })}</div>;
}

const EFFORT_LABELS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', minimal: 'Minimal', none: 'None' };

function Option({ label, problem, value, choices, disabled, onChange }: { label: string; problem?: string | undefined; value: string; choices: readonly { id: string; label: string }[]; disabled: boolean; onChange: (value: string) => void }) {
  return <label className="agent-option"><span>{problem ?? label}</span>
    <select aria-label={label} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
      {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
    </select>
  </label>;
}
