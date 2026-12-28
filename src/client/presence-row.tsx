import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Board } from '../domain/board';
import { boardAgents } from './object-runs';
import { useWorkingAgents } from './object-actions';
import { ParticipantIcon } from './participant-icon';
import { useOnlineIds } from './poll-ids';
import { usePopover } from './popover';
import { drawnRow, iconName, leftRow, presentNow, rowLabel, rowOf, type Drawn, type Left, type Present } from './presence';

/** The width under which the top bar compacts its islands (style.css). */
const NARROW = '(max-width: 720px)';
/** How long an icon that left stays drawn, while it shrinks away. */
const LEAVE_MS = 160;

function useNarrow() {
  return useSyncExternalStore(changed => {
    const media = matchMedia(NARROW);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, () => matchMedia(NARROW).matches);
}

/** The icons to draw: those `shown`, and for a moment those that just left `all`, in the place they had. */
function useLeaving(shown: readonly Present[], all: readonly Present[]): Drawn[] {
  const key = shown.map(entry => entry.actor.id).join(' ');
  const [last, setLast] = useState({ key, shown });
  const [left, setLeft] = useState<readonly Left[]>([]);
  // Said while drawing, so an icon that leaves is never taken off the page first.
  if (last.key !== key) {
    setLast({ key, shown });
    const here = new Set(all.map(entry => entry.actor.id));
    setLeft([...left.filter(entry => !here.has(entry.actor.id)), ...leftRow(last.shown, all)]);
  }
  useEffect(() => {
    if (!left.length) return;
    const timer = setTimeout(() => setLeft([]), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [left]);
  return drawnRow(shown, left);
}

/** Who has the board open, in the top bar: a row of icons that is one button, and the list it opens below the bar. */
export function PresenceRow({ board, me }: { board: Board; me: string }) {
  const popover = usePopover();
  const online = useOnlineIds(), agents = boardAgents(board, useWorkingAgents());
  const entries = presentNow(board.participants, online, me, agents);
  const { shown, more } = rowOf(entries, useNarrow() ? 1 : 3);
  const drawn = useLeaving(shown, entries);
  const place = useRef<HTMLDivElement>(null);
  const empty = !entries.length, myself = board.participants[me];
  useEffect(() => {
    if (!empty) return;
    // The row is about to go. Focus on it, or in its list, moves to the next thing in the bar rather than to the board.
    const held = [popover.trigger.ref.current, popover.panel.ref.current].some(element => element?.contains(document.activeElement));
    popover.close();
    // Not Share or Retry: Share turns itself off when the Host is gone, on a slower poll, and would drop the focus again.
    if (held) place.current?.parentElement?.querySelector<HTMLElement>('.presence ~ button:not(.bar-share, .bar-retry, :disabled)')?.focus();
  }, [empty]);
  // The viewer first, then the others with the board open, then the agents at work.
  const listed = [...entries.filter(entry => !entry.working), ...entries.filter(entry => entry.working)];
  return <>
    <div ref={place} className="presence">{drawn.length > 0 && <button {...popover.trigger} className="presence-row" aria-haspopup="dialog" aria-label={rowLabel(entries)}>
      {drawn.map(entry => <span key={entry.actor.id} className="presence-who" data-working={entry.working || undefined} data-leaving={entry.leaving || undefined}>
        <ParticipantIcon actor={entry.actor}/><span className="presence-tip">{iconName(entry)}</span>
      </span>)}
      {more > 0 && <span className="presence-more">+{more}</span>}
      {/* Keyboard focus is on the row, not on one icon, so it names them all. */}
      <span className="presence-tip presence-all">{entries.map(iconName).join(', ')}</span>
    </button>}</div>
    <div {...popover.panel} className="bar-popover online-now" aria-label="Online now">
      <ul tabIndex={-1} data-autofocus>
        {myself && <li><ParticipantIcon actor={myself}/><span className="online-name">{myself.name} <span className="online-you">(you)</span></span></li>}
        {listed.map(({ actor, working }) => <li key={actor.id}>
          <ParticipantIcon actor={actor}/><span className="online-name">{actor.name}</span>
          {working && <span className="online-working">Working…</span>}
        </li>)}
      </ul>
    </div>
  </>;
}
