import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Board } from '../domain/board';
import { boardAgents } from './object-runs';
import { useWorkingAgents } from './object-actions';
import { ParticipantIcon } from './participant-icon';
import { useOnlineIds } from './poll-ids';
import { usePopover } from './popover';
import { iconName, presentNow, rowLabel, rowOf, type Present } from './presence';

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

type Drawn = Present & { leaving?: boolean };

/** The icons to draw: those of `now`, and for a moment those that just left, in the place they had. */
function useLeaving(now: readonly Present[]): Drawn[] {
  const key = now.map(entry => entry.actor.id).join(' ');
  const [last, setLast] = useState({ key, list: now });
  const [gone, setGone] = useState<readonly (Present & { at: number })[]>([]);
  const here = new Set(now.map(entry => entry.actor.id));
  // Said while drawing, so an icon that leaves is never taken off the page first.
  if (last.key !== key) {
    setLast({ key, list: now });
    setGone([...gone.filter(entry => !here.has(entry.actor.id)), ...last.list.flatMap((entry, at) => here.has(entry.actor.id) ? [] : [{ ...entry, at }])]);
  }
  useEffect(() => {
    if (!gone.length) return;
    const timer = setTimeout(() => setGone([]), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [gone]);
  const drawn: Drawn[] = [...now];
  for (const { at, ...entry } of gone) if (!here.has(entry.actor.id)) drawn.splice(at, 0, { ...entry, leaving: true });
  return drawn;
}

/** Who has the board open, in the top bar: a row of icons that is one button, and the list it opens below the bar. */
export function PresenceRow({ board, me }: { board: Board; me: string }) {
  const popover = usePopover();
  const online = useOnlineIds(), agents = boardAgents(board, useWorkingAgents());
  const entries = presentNow(board.participants, online, me, agents);
  const { shown, more } = rowOf(entries, useNarrow() ? 1 : 3);
  const drawn = useLeaving(shown);
  const empty = !entries.length, myself = board.participants[me];
  useEffect(() => { if (empty) popover.close(); }, [empty]);
  // The viewer first, then the others with the board open, then the agents at work.
  const listed = [...entries.filter(entry => !entry.working), ...entries.filter(entry => entry.working)];
  return <>
    <div className="presence">{drawn.length > 0 && <button {...popover.trigger} className="presence-row" aria-haspopup="dialog" aria-label={rowLabel(entries)}>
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
