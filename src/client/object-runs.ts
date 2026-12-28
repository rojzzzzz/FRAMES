import type { Actor, Board } from '../domain/board';
import { agentTasks } from '../domain/agent-task';
import { sameName } from '../domain/participants';
import { ACTION_PROGRESS, actionRequest, requestText, type ObjectAction } from '../domain/object-actions';

/** One agent task the host reports on the board poll. */
export type AgentRun = { id: string; agent: string; status: 'queued' | 'active' | 'failed' | 'interrupted'; activity?: string };
/** An agent's participant ID and the object its badge sits on. */
export type AgentBadgePlace = { agent: string; object: string };
/** The agents people can mention, the runs everyone may see and where each working agent is, as the host sends them on each board poll. */
export type AgentsInfo = { agents: string[]; runs: AgentRun[]; badges: AgentBadgePlace[] };
const NOBODY: readonly string[] = [];
const STATUSES: readonly string[] = ['queued', 'active', 'failed', 'interrupted'];

/** Reads the host's `X-Frames-Agents` header; a missing or unreadable one means no agents and no runs. */
export function parseAgentsHeader(value: string | null): AgentsInfo {
  const none: AgentsInfo = { agents: [], runs: [], badges: [] };
  if (!value) return none;
  try {
    const parsed = JSON.parse(decodeURIComponent(value)) as { agents?: unknown; runs?: unknown; badges?: unknown };
    const agents = Array.isArray(parsed.agents) ? parsed.agents.filter((name): name is string => typeof name === 'string') : [];
    const runs = Array.isArray(parsed.runs) ? parsed.runs.filter((run): run is AgentRun => !!run && typeof run === 'object' && typeof run.id === 'string' && typeof run.agent === 'string' && STATUSES.includes(run.status)) : [];
    const badges = Array.isArray(parsed.badges) ? parsed.badges.filter((badge): badge is AgentBadgePlace => !!badge && typeof badge === 'object' && typeof badge.agent === 'string' && typeof badge.object === 'string') : [];
    return { agents, runs, badges };
  } catch { return none; }
}

/** What the corner of an object shows while an agent works for a choice made there. */
export type CornerRun = { agent: string; action: ObjectAction; state: 'starting' | 'working' | 'failed' | 'interrupted'; text: string; requestId?: string };
/** A choice this browser has made that the host has not reported yet. */
export type Pending = { agent: string; action: ObjectAction; language?: string; at: number };
/** How long a choice may wait for the host to report it before the corner goes back to the button. */
export const PENDING_MS = 10_000;
const sameRun = (a: CornerRun | undefined, b: CornerRun | undefined) =>
  a === b || (!!a && !!b && a.agent === b.agent && a.action === b.action && a.state === b.state && a.text === b.text && a.requestId === b.requestId);

/** The runs to show on each object's corner, from the host's runs and this browser's own fresh choices. */
export function cornerRuns(board: Board, runs: readonly AgentRun[], pending: ReadonlyMap<string, Pending>, dismissed: ReadonlySet<string>, now: number): Map<string, CornerRun> {
  const shown = new Map<string, CornerRun>();
  if (!runs.length && !pending.size) return shown;
  const names = [...new Set([...runs.map(run => run.agent), ...[...pending.values()].map(choice => choice.agent)])];
  const messages = new Map(board.discussions.flatMap(d => d.origin.objectId === null || !board.objects.some(o => o.id === d.origin.objectId)
    ? [] : d.messages.map(message => [message.id, { message, objectId: d.origin.objectId! }] as const)));
  for (const run of runs) {
    const asked = messages.get(run.id), request = asked && actionRequest(asked.message.text, [run.agent]);
    if (!asked || !request) continue;
    const settled = run.status === 'failed' || run.status === 'interrupted';
    if (settled && dismissed.has(run.id)) continue;
    // A working run outranks an old failure on the same object; among the same kind the later one wins.
    const before = shown.get(asked.objectId);
    if (before && (before.state === 'working' || before.state === 'starting') && settled) continue;
    const specific = run.activity && run.activity !== 'Working…' ? run.activity : undefined;
    shown.set(asked.objectId, { agent: run.agent, action: request.action, requestId: run.id,
      ...settled ? { state: run.status as 'failed' | 'interrupted', text: run.status === 'failed' ? 'Failed' : 'Interrupted' }
        : { state: 'working' as const, text: run.status === 'queued' ? 'Waiting…' : specific ?? ACTION_PROGRESS[request.action] } });
  }
  const answered = pending.size ? agentTasks(board) : new Map();
  for (const [objectId, choice] of pending) {
    if (shown.has(objectId) || now - choice.at > PENDING_MS) continue;
    const text = requestText(choice.agent, choice.action, choice.language);
    const request = board.discussions.filter(d => d.origin.objectId === objectId).flatMap(d => d.messages).findLast(message => message.text === text);
    // Gone from the board (undone), or already answered: nothing is starting.
    if (!request || answered.get(request.id)?.result) continue;
    shown.set(objectId, { agent: choice.agent, action: choice.action, state: 'starting', text: ACTION_PROGRESS[choice.action] });
  }
  return shown;
}

/** What one object's corner needs: whether to draw it and the run to show. */
export type CornerView = { shown: boolean; run: CornerRun | undefined };
const HIDDEN: CornerView = { shown: false, run: undefined };
/** What the corner's bar needs to know and do, set by the board. */
export type ActionSession = {
  /** The agents people can pick, as they appear on the board. */
  agents: readonly Actor[]; joined: boolean; connected: boolean;
  /** Sends an ordinary message in the object's discussion. */
  post: (objectId: string, text: string) => void;
  openDiscussion: (objectId: string) => void;
};
const NO_SESSION: ActionSession = { agents: [], joined: false, connected: false, post: () => {}, openDiscussion: () => {} };
const LAST_LANGUAGE_KEY = 'frames.translate-language';
const DISMISSED_KEY = 'frames.dismissed-runs';

/**
 * Which object shows the mini button, which has a run in its corner, and the one bar that may be open.
 * One store serves the whole board: every object asks only about itself and hears only about its own changes,
 * so pointing at objects or a run's progress never redraws the others.
 */
export class CornerStore {
  private hovered: string | null = null;
  private focused: string | null = null;
  private selected: string[] = [];
  private opened: string | null = null;
  private runs: readonly AgentRun[] = [];
  private runsKey = '';
  private derived = new Map<string, CornerRun>();
  private pending = new Map<string, Pending>();
  private dismissed: Set<string>;
  private board: Board | undefined;
  private views = new Map<string, CornerView>();
  private listeners = new Map<string, Set<() => void>>();
  private leaving: ReturnType<typeof setTimeout> | undefined;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private current: ActionSession = NO_SESSION;
  private names: readonly string[] = [];
  private busyAgents: readonly string[] = [];
  /** The agents whose badge is on each object. */
  private badges = new Map<string, readonly string[]>();
  /** The element the bar is drawn into, so it keeps its size and place whatever the board's zoom. */
  stage: HTMLElement | null = null;

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = undefined) {
    // A browser that blocks storage throws on the first read; the board then just forgets dismissals and the language.
    try { this.storage ??= globalThis.localStorage; this.dismissed = new Set(JSON.parse(this.storage.getItem(DISMISSED_KEY) ?? '[]') as string[]); } catch { this.dismissed = new Set(); }
  }

  get session() { return this.current; }
  get open() { return this.opened; }
  get agents() { return this.current.agents; }
  /** The selection's size, so a multiple selection shows no button. */
  get selection() { return this.selected.length; }

  subscribe = (key: string, listener: () => void) => {
    const set = this.listeners.get(key) ?? new Set();
    set.add(listener); this.listeners.set(key, set);
    return () => { set.delete(listener); if (!set.size) this.listeners.delete(key); };
  };
  view = (id: string): CornerView => this.views.get(id) ?? HIDDEN;
  private compute(id: string): CornerView {
    const run = this.derived.get(id);
    const wanted = this.selected.length <= 1 && (id === this.hovered || id === this.focused || id === this.selected[0]);
    return { shown: wanted || id === this.opened || !!run, run };
  }
  /** Redraws the given objects, and only those whose view changed. */
  private touch(...ids: (string | null)[]) {
    for (const id of new Set(ids)) {
      if (id === null) continue;
      const next = this.compute(id), before = this.views.get(id) ?? HIDDEN;
      if (next.shown === before.shown && sameRun(next.run, before.run)) continue;
      if (next.shown || next.run) this.views.set(id, next); else this.views.delete(id);
      this.listeners.get(id)?.forEach(listener => listener());
    }
  }
  private announce() { this.listeners.get('*')?.forEach(listener => listener()); }

  hover(id: string | null) {
    clearTimeout(this.leaving);
    if (id === null) { this.leaving = setTimeout(() => this.setHover(null), 220); return; }
    this.setHover(id);
  }
  private setHover(id: string | null) { const before = this.hovered; if (before === id) return; this.hovered = id; this.touch(before, id); }
  focus(id: string | null) { const before = this.focused; if (before === id) return; this.focused = id; this.touch(before, id); }
  select(ids: readonly string[]) {
    if (ids.length === this.selected.length && ids.every((id, i) => id === this.selected[i])) return;
    const touched = [...this.selected, ...ids, this.hovered, this.focused, this.opened];
    this.selected = [...ids];
    // The bar belongs to one object: a multiple selection, or another object chosen, closes it.
    if (this.opened !== null && (ids.length > 1 || (ids.length === 1 && ids[0] !== this.opened))) this.opened = null;
    this.touch(...touched);
    this.announce();
  }
  openFor(id: string | null) { const before = this.opened; if (before === id) return; this.opened = id; this.touch(before, id); this.announce(); }

  /** The agents the host says people can mention, in its order. */
  get agentNames() { return this.names; }
  /** What the host's board poll says; each part is acted on only when it changed. */
  setAgentInfo({ agents, runs, badges }: AgentsInfo) {
    if (agents.length !== this.names.length || agents.some((name, i) => name !== this.names[i])) { this.names = agents; this.listeners.get('agents')?.forEach(listener => listener()); }
    this.setRuns(runs);
    this.setBadges(badges);
  }
  /** The participant IDs of the agents working on the object. */
  badgesOn = (id: string): readonly string[] => this.badges.get(id) ?? NOBODY;
  private setBadges(badges: readonly AgentBadgePlace[]) {
    const next = new Map<string, string[]>();
    for (const { agent, object } of badges) next.set(object, [...next.get(object) ?? [], agent]);
    for (const id of new Set([...this.badges.keys(), ...next.keys()])) {
      const before = this.badgesOn(id), after = next.get(id) ?? NOBODY;
      if (before.length === after.length && before.every((agent, i) => agent === after[i])) continue;
      if (after.length) this.badges.set(id, after); else this.badges.delete(id);
      this.listeners.get(`badge:${id}`)?.forEach(listener => listener());
    }
  }
  /** The names of the agents with a run active now, in the order of their runs. */
  get working() { return this.busyAgents; }
  private setWorking(runs: readonly AgentRun[]) {
    const next = [...new Set(runs.filter(run => run.status === 'active').map(run => run.agent))];
    if (next.length === this.busyAgents.length && next.every((agent, i) => agent === this.busyAgents[i])) return;
    this.busyAgents = next;
    this.listeners.get('working')?.forEach(listener => listener());
  }
  /** What the host says is running; changes only when the list does. */
  setRuns(runs: readonly AgentRun[]) {
    const key = JSON.stringify(runs);
    if (key === this.runsKey) return;
    this.runsKey = key; this.runs = runs;
    this.setWorking(runs);
    this.recompute();
  }
  setBoard(board: Board) {
    this.board = board;
    if (this.runs.length || this.pending.size || this.derived.size) this.recompute();
  }
  private recompute() {
    if (!this.board) return;
    const now = Date.now(), next = cornerRuns(this.board, this.runs, this.pending, this.dismissed, now);
    // A choice the host now reports, or that ran out of time, is no longer waiting.
    for (const [id, choice] of this.pending) if (now - choice.at > PENDING_MS || (next.get(id) && next.get(id)!.state !== 'starting')) this.pending.delete(id);
    const ids = new Set([...this.derived.keys(), ...next.keys()]);
    for (const id of ids) { const kept = this.derived.get(id); if (sameRun(kept, next.get(id))) next.set(id, kept!); }
    this.derived = next;
    this.touch(...ids);
    clearTimeout(this.expiry);
    if (this.pending.size) this.expiry = setTimeout(() => this.recompute(), PENDING_MS + 50);
  }

  /** Whether a choice made now would start a second run for the object. */
  busy(objectId: string) { const run = this.derived.get(objectId); return this.pending.has(objectId) || run?.state === 'working' || run?.state === 'starting'; }
  /** Records a choice before it is sent, so the corner shows it at once and a second click starts nothing. False when one is already running. */
  begin(objectId: string, choice: Omit<Pending, 'at'>): boolean {
    if (this.busy(objectId)) return false;
    this.pending.set(objectId, { ...choice, at: Date.now() });
    this.recompute();
    return true;
  }
  /** Marks a failed run as seen, so its object offers the button again. */
  dismiss(requestId: string) {
    this.dismissed.add(requestId);
    try { this.storage?.setItem(DISMISSED_KEY, JSON.stringify([...this.dismissed].slice(-50))); } catch { /* A browser that cannot save keeps it for this page. */ }
    this.recompute();
  }

  setSession(session: ActionSession) {
    const before = this.current;
    this.current = session;
    if (before.agents.length !== session.agents.length || before.agents.some((actor, i) => {
      const next = session.agents[i];
      return actor.id !== next?.id || actor.icon !== next.icon || actor.name !== next.name;
    })
      || before.joined !== session.joined || before.connected !== session.connected) this.announce();
  }

  /** The language Translate used last in this browser, if it is still offered. */
  lastLanguage(offered: readonly string[]): string | undefined {
    try { const saved = this.storage?.getItem(LAST_LANGUAGE_KEY); return saved && offered.includes(saved) ? saved : undefined; } catch { return undefined; }
  }
  rememberLanguage(language: string) { try { this.storage?.setItem(LAST_LANGUAGE_KEY, language); } catch { /* Not kept. */ } }

  /** Starts following where the pointer and keyboard are on the board; call the result to stop. */
  track(root: HTMLElement): () => void {
    const nodeId = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>('.react-flow__node')?.dataset['id'] ?? null;
    const over = (e: PointerEvent) => { if (!e.buttons && e.pointerType !== 'touch') this.hover(nodeId(e.target)); };
    const leave = () => this.hover(null);
    const focusin = (e: FocusEvent) => { const id = nodeId(e.target); this.focus(id !== null && (e.target as Element).matches(':focus-visible') ? id : null); };
    const focusout = (e: FocusEvent) => { if (nodeId(e.relatedTarget) !== nodeId(e.target)) this.focus(null); };
    root.addEventListener('pointerover', over); root.addEventListener('pointerleave', leave);
    root.addEventListener('focusin', focusin); root.addEventListener('focusout', focusout);
    return () => {
      root.removeEventListener('pointerover', over); root.removeEventListener('pointerleave', leave);
      root.removeEventListener('focusin', focusin); root.removeEventListener('focusout', focusout);
      clearTimeout(this.leaving); clearTimeout(this.expiry);
    };
  }
}

/** The agents named by the host that are on the board as participants, in the host's order. */
export function boardAgents(board: Pick<Board, 'participants'>, names: readonly string[]): Actor[] {
  const actors = Object.values(board.participants);
  return names.flatMap(name => actors.find(actor => actor.kind === 'agent' && sameName(actor.name, name)) ?? []);
}
