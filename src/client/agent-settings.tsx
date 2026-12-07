import { useEffect, useState } from 'react';
import type { Board } from '../domain/board';
import { MAX_NAME_LENGTH, nameFormatProblem, sameName } from '../domain/participants';
import { ParticipantIcon } from './participant-icon';
import { Switch } from './preferences-panel';

/** One agent as the host sets it up: whether collaborators can mention it, under which name, and with which model. */
export type AgentSetting = { id: string; product: string; enabled: boolean; name: string; model: string; models: { id: string; label: string }[] };

/** The host's agent settings: undefined while they load, null when they cannot be read. Guests never load them. */
export function useAgentSettings(host: boolean) {
  const [agents, setAgents] = useState<AgentSetting[] | null>();
  useEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    fetch('/api/agent-settings', { cache: 'no-store', signal: controller.signal }).then(async response => {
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
  const response = await fetch('/api/agent-settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId },
    body: JSON.stringify({ agents: agents.map(({ id, enabled, name, model }) => ({ id, enabled, name: name.trim(), model })) }),
  });
  const reply = await response.json().catch(() => ({})) as { agents?: AgentSetting[]; error?: string };
  if (!response.ok || !reply.agents) throw new Error(reply.error ?? 'Could not save the agents. Try again.');
  return reply.agents;
}

/** A tile per agent: its icon on the board, its @name, whether it is on, and how it runs. A disabled agent's settings rest. */
export function AgentTiles({ board, agents, busy, onChange }: { board: Board; agents: readonly AgentSetting[]; busy: boolean; onChange: (agents: AgentSetting[]) => void }) {
  return <div className="agent-tiles">{agents.map(agent => {
    const update = (change: Partial<AgentSetting>) => onChange(agents.map(item => item.id === agent.id ? { ...item, ...change } : item));
    const member = Object.values(board.participants).find(actor => actor.kind === 'agent' && sameName(actor.name, agent.name.trim()));
    return <div key={agent.id} className="agent-tile" role="group" aria-label={agent.product} data-enabled={agent.enabled}>
      <div className="agent-top">
        <ParticipantIcon actor={member ?? { id: agent.id, name: agent.name || agent.product, kind: 'agent' }}/>
        <label className="agent-handle"><span aria-hidden="true">@</span>
          <input aria-label={`${agent.product} name`} value={agent.name} maxLength={MAX_NAME_LENGTH} spellCheck={false} readOnly={busy} onChange={e => update({ name: e.target.value })}/>
        </label>
        <Switch label={`Enable ${agent.product}`} checked={agent.enabled} disabled={busy} onChange={enabled => update({ enabled })}/>
      </div>
      {/* Reasoning and speed (ON-06) join Model here as further options. */}
      <label className="agent-option"><span>Model</span>
        <select aria-label="Model" value={agent.model} disabled={!agent.enabled || busy} onChange={e => update({ model: e.target.value })}>
          {agent.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
        </select>
      </label>
    </div>;
  })}</div>;
}
