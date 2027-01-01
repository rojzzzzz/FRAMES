import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useInternalNode, useViewport } from '@xyflow/react';
import type { Actor, Board, BoardObject, Geometry } from '../domain/board';
import { sameName } from '../domain/participants';
import { ACTION_LABELS, actionsFor, LANGUAGES, requestText, type ObjectAction } from '../domain/object-actions';
import { Icon } from './icon';
import { usePhone } from './phone';
import { ParticipantIcon } from './participant-icon';
import { placeBar } from './bar-place';
import { boardAgents, CornerStore, parseAgentsHeader, type CornerRun, type CornerView } from './object-runs';
import './object-actions.css';

/** The one board on this page: every object asks it only about itself. */
const corners = new CornerStore();
/** Takes in what the host's board poll says about agents. */
export function announceAgents(header: string | null) { corners.setAgentInfo(parseAgentsHeader(header)); }

const EMOJI: Record<ObjectAction, string> = { shorten: '✂️', research: '🔍', draw: '🎨', translate: '🌐', explain: '💡' };
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/** Keeps the store told what the board knows: who may act, which agents are there, what is selected. Call once from the board. */
export function useObjectActions({ board, joined, connected, selected, stage, post, openDiscussion }: {
  board: Board; joined: boolean; connected: boolean; selected: readonly string[]; stage: RefObject<HTMLElement | null>;
  post: (objectId: string, text: string) => void; openDiscussion: (objectId: string) => void;
}) {
  const names = useAgentNames();
  const agents = boardAgents(board, names), key = agents.map(actor => `${actor.id}:${actor.name}:${actor.icon ?? ''}`).join('|');
  const latest = useRef({ post, openDiscussion });
  latest.current = { post, openDiscussion };
  useEffect(() => {
    corners.setSession({ agents, joined, connected, post: (id, text) => latest.current.post(id, text), openDiscussion: id => latest.current.openDiscussion(id) });
    // `agents` follows `key`: a new array of the same agents changes nothing.
  }, [key, joined, connected]);
  useEffect(() => { corners.select(selected); }, [selected]);
  useEffect(() => { corners.setBoard(board); }, [board]);
  useEffect(() => {
    const element = stage.current;
    corners.stage = element;
    return element ? corners.track(element) : undefined;
  }, [stage]);
}

/** The names of the agents on now, as the board calls them. */
export function useAgentNames(): readonly string[] {
  return useSyncExternalStore(useCallback(listener => corners.subscribe('agents', listener), []), () => corners.agentNames);
}

/** The names of the agents with a run active now. */
export function useWorkingAgents(): readonly string[] {
  return useSyncExternalStore(useCallback(listener => corners.subscribe('working', listener), []), () => corners.working);
}

/** What an object's corner shows: whether to draw it, and the run to show there. */
export function useCorner(id: string): CornerView {
  return useSyncExternalStore(useCallback(listener => corners.subscribe(id, listener), [id]), () => corners.view(id));
}
/** The participant IDs of the agents working on an object now. */
export function useAgentsOn(id: string): readonly string[] {
  return useSyncExternalStore(useCallback(listener => corners.subscribe(`badge:${id}`, listener), [id]), () => corners.badgesOn(id));
}
/** Asks an agent to do something with an object, in the object's own discussion. */
export function askAgent(objectId: string, action: ObjectAction, agent: string, language?: string) {
  if (!corners.begin(objectId, { agent, action, ...language ? { language } : {} })) return;
  if (language) corners.rememberLanguage(language);
  corners.session.post(objectId, requestText(agent, action, language));
}
const useBoardState = <T,>(read: () => T) => useSyncExternalStore(useCallback(listener => corners.subscribe('*', listener), []), read);

/** What agents can be asked to do with an object now, and which agents; no options when nobody can answer. */
export function useAskable(object: BoardObject | undefined, mediaType?: string): { options: ObjectAction[]; agents: readonly Actor[] } {
  const session = useBoardState(() => corners.session);
  const available = object && session.joined && session.connected && session.agents.length > 0;
  return { options: available ? actionsFor(object, mediaType) : [], agents: session.agents };
}

/** The mini button on an object's top left corner, or the agent's icon and what it is doing while a run started from it works. */
export function ObjectCorner({ object, mediaType, box, selected, run }: { object: BoardObject; mediaType: string | undefined; box: Geometry; selected: boolean; run: CornerRun | undefined }) {
  const viewport = useViewport(), { zoom } = viewport, session = useBoardState(() => corners.session);
  const open = useBoardState(() => corners.open === object.id);
  const button = useRef<HTMLButtonElement>(null);
  const options = actionsFor(object, mediaType), phone = usePhone();
  // The phone's bar offers the same choices.
  const available = !phone && session.joined && session.connected && session.agents.length > 0 && options.length > 0;
  useEffect(() => { if (open && !available) corners.openFor(null); }, [open, available]);
  // A selected object shows resize handles on this corner, and a small one has no room: the button moves out and leaves them free.
  const outward = selected || Math.min(box.width, box.height) * zoom < 56;
  const style = { '--inverse': 1 / zoom } as CSSProperties;
  // An object against the edge of the view keeps its button on screen. A selected one keeps it clear of the handle instead; panning brings it back.
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = run ? slot.current : button.current, stage = corners.stage;
    if (!element || !stage) return;
    element.style.removeProperty('--nudge-x'); element.style.removeProperty('--nudge-y');
    if (selected) return;
    const mark = element.getBoundingClientRect(), area = stage.getBoundingClientRect();
    const dx = Math.max(0, area.left + 4 - mark.left) || Math.min(0, area.right - 4 - mark.right), dy = Math.max(0, area.top + 4 - mark.top) || Math.min(0, area.bottom - 4 - mark.bottom);
    if (dx) element.style.setProperty('--nudge-x', `${dx}px`);
    if (dy) element.style.setProperty('--nudge-y', `${dy}px`);
  }, [viewport, selected, run, box.width, box.height, outward]);
  if (run) return <RunPill ref={slot} object={object} run={run} actor={session.agents.find(actor => sameName(actor.name, run.agent))} outward={outward} style={style}/>;
  if (!available) return null;
  return <>
    <button ref={button} type="button" className={`object-corner nodrag nopan${outward ? ' outward' : ''}`} style={style} aria-label="Ask an agent" title="Ask an agent"
      aria-haspopup="dialog" aria-expanded={open} onPointerDown={stop} onDoubleClick={stop} onClick={e => { e.stopPropagation(); corners.openFor(open ? null : object.id); }}>
      <Icon name="bolt"/>
    </button>
    {open && corners.stage && createPortal(<ActionBar object={object} options={options} agents={session.agents} button={button}/>, corners.stage)}
  </>;
}

interface RunPillProps { object: BoardObject; run: CornerRun; actor: Actor | undefined; outward: boolean; style: CSSProperties; ref: RefObject<HTMLDivElement | null> }
function RunPill({ object, run, actor, outward, style, ref }: RunPillProps) {
  const settled = run.state === 'failed' || run.state === 'interrupted';
  return <div ref={ref} className={`object-run-slot${outward ? ' outward' : ''}`} style={style} role="status">
    <button type="button" className="object-run nodrag nopan" data-state={run.state} aria-label={`${run.agent}: ${run.text}. Open the discussion`} title={run.text}
      onPointerDown={stop} onDoubleClick={stop} onClick={e => { e.stopPropagation(); if (settled && run.requestId) corners.dismiss(run.requestId); corners.session.openDiscussion(object.id); }}>
      <ParticipantIcon actor={actor ?? { id: run.agent, name: run.agent, kind: 'agent' }}/><span>{run.text}</span>
    </button>
  </div>;
}

/** The two-step bar over an object: the option, then the agent (and, for Translate, the language). */
function ActionBar({ object, options, agents, button }: { object: BoardObject; options: ObjectAction[]; agents: readonly Actor[]; button: RefObject<HTMLButtonElement | null> }) {
  const bar = useRef<HTMLDivElement>(null), languageId = useId();
  const [step, setStep] = useState<ObjectAction | null>(null);
  /** The option to return focus to when a step is left. */
  const from = useRef<ObjectAction | null>(null);
  const [language, setLanguage] = useState(() => corners.lastLanguage(LANGUAGES) ?? LANGUAGES[0]!);
  const viewport = useViewport(), { x, y } = useInternalNode(object.id)?.internals.positionAbsolute ?? object.geometry;
  const [resized, setResized] = useState(0);
  const close = useCallback((back?: boolean) => {
    if (back) button.current?.focus({ preventScroll: true });
    corners.openFor(null);
  }, [button]);

  // Follows the object through pan, zoom and edits, at a fixed size.
  useLayoutEffect(() => {
    const element = bar.current, trigger = button.current, stage = corners.stage, node = trigger?.closest('.react-flow__node');
    if (!element || !trigger || !stage || !node) return;
    const area = stage.getBoundingClientRect(), shape = node.getBoundingClientRect(), mark = trigger.getBoundingClientRect();
    const topBar = document.querySelector('.top-bar')?.getBoundingClientRect().bottom ?? area.top;
    const at = placeBar({ view: { left: 0, top: 0, right: area.width, bottom: area.height }, minTop: Math.max(0, topBar - area.top), bar: { width: element.offsetWidth, height: element.offsetHeight },
      top: shape.top - area.top, bottom: shape.bottom - area.top, buttonLeft: mark.left + mark.width / 2 - 13 - area.left, buttonTop: mark.top + mark.height / 2 - 13 - area.top });
    element.style.left = `${at.left}px`; element.style.top = `${at.top}px`;
    element.style.transformOrigin = `${Math.max(12, Math.min(element.offsetWidth - 12, mark.left + mark.width / 2 - area.left - at.left))}px ${at.below ? '0' : '100%'}`;
  }, [viewport, step, object.geometry, x, y, button, resized]);
  useEffect(() => {
    const again = () => setResized(n => n + 1);
    globalThis.addEventListener('resize', again);
    return () => globalThis.removeEventListener('resize', again);
  }, []);

  // Focus goes to the first choice of each step; a click anywhere else closes the bar.
  useEffect(() => {
    const back = step === null && from.current ? bar.current?.querySelector<HTMLElement>(`[data-option="${from.current}"]`) : undefined;
    (back ?? bar.current?.querySelector<HTMLElement>('.op, .md'))?.focus({ preventScroll: true });
  }, [step]);
  const leave = () => { from.current = step; setStep(null); };
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [close, button]);

  function start(action: ObjectAction, agent: Actor) {
    const chosen = action === 'translate' ? language : undefined;
    const node = button.current?.closest<HTMLElement>('.react-flow__node');
    askAgent(object.id, action, agent.name, chosen);
    corners.openFor(null);
    node?.focus({ preventScroll: true });
  }
  function choose(action: ObjectAction) {
    // With one agent connected the option is the whole choice, except Translate, which still needs its language.
    if (agents.length === 1 && action !== 'translate') start(action, agents[0]!);
    else setStep(action);
  }
  function key(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Tab') e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (step) leave(); else close(true);
      return;
    }
    const move = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'Home' ? 'first' : e.key === 'End' ? 'last' : 0;
    if (!move || (e.target as HTMLElement).tagName === 'SELECT') return;
    const buttons = [...bar.current!.querySelectorAll<HTMLButtonElement>('button')], at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = move === 'first' ? 0 : move === 'last' ? buttons.length - 1 : (at + move + buttons.length) % buttons.length;
    e.preventDefault(); buttons[next]?.focus({ preventScroll: true });
  }
  const label = step ? ACTION_LABELS[step] : 'What should an agent do?';
  return <div ref={bar} className="object-bar" role="dialog" aria-label={label} onKeyDown={key} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && e.relatedTarget !== button.current) close(); }} onPointerDown={stop} onClick={stop} onDoubleClick={stop} onContextMenu={e => { e.stopPropagation(); e.preventDefault(); }}>
    {step === null ? options.map(action => <button key={action} type="button" className="op" data-option={action} onClick={() => choose(action)}>
      <i aria-hidden="true">{EMOJI[action]}</i>{ACTION_LABELS[action]}</button>)
      : <>
        <button type="button" className="bk" aria-label="Back" onClick={leave}><Icon name="back"/></button>
        <span className="ttl">{step === 'translate' ? <>
          <label htmlFor={languageId}>Translate to</label>
          <select id={languageId} value={language} onChange={e => setLanguage(e.target.value)}>{LANGUAGES.map(name => <option key={name}>{name}</option>)}</select></> : ACTION_LABELS[step]}</span>
        {agents.map(agent => <button key={agent.id} type="button" className="md" onClick={() => start(step, agent)}><ParticipantIcon actor={agent}/>{agent.name}</button>)}
      </>}
  </div>;
}
