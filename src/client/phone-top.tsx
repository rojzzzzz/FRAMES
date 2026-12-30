import type { Board, BoardObject } from '../domain/board';
import { Icon } from './icon';
import { boardAgents } from './object-runs';
import { useWorkingAgents } from './object-actions';
import { ParticipantIcon } from './participant-icon';
import { useOnlineIds } from './poll-ids';
import { usePopover } from './popover';
import { presentNow, rowOf } from './presence';
import { useShareLink } from './share-button';

/** The board's name on a phone, and the places on the board it leads to. */
export function PhonePlaces({ title, mark, sections, onSection, onWhole }: { title: string; mark: string; sections: BoardObject[]; onSection: (id: string) => void; onWhole: () => void }) {
  const popover = usePopover();
  const go = (action: () => void) => () => { popover.dismiss(); action(); };
  return <>
    <button {...popover.trigger} className="phone-pill phone-place" aria-haspopup="dialog"><img src={mark} width="26" height="26" alt=""/><span>{title}</span><Icon name="chevron"/></button>
    <div {...popover.panel} className="bar-popover phone-menu" aria-label="Sections">
      {sections.map(section => <button key={section.id} type="button" onClick={go(() => onSection(section.id))}><Icon name="section"/><span>{section.content.text || 'Section'}</span></button>)}
      <button type="button" onClick={go(onWhole)}><Icon name="fit"/><span>Whole board</span></button>
    </div>
  </>;
}

/** Who is here, in one pill, with everything about the person and the link behind it. */
export function PhonePeople({ board, me, unread, onMentions, onPreferences, onMe, onError }: {
  board: Board; me: string; unread: number; onMentions: (opener: HTMLElement | null) => void; onPreferences: (opener: HTMLElement | null) => void; onMe: () => void; onError: (message: string) => void;
}) {
  const popover = usePopover(), pill = popover.trigger.ref, myself = board.participants[me], share = useShareLink(onError);
  const others = presentNow(board.participants, useOnlineIds(), me, boardAgents(board, useWorkingAgents()));
  const { shown, more } = rowOf(others, 2);
  const go = (action: () => void) => () => { popover.close(); action(); };
  return <>
    <button {...popover.trigger} className="phone-pill phone-people" aria-haspopup="dialog" aria-label={unread ? `People and settings, ${unread} unread ${unread === 1 ? 'mention' : 'mentions'}` : 'People and settings'}>
      {shown.map(({ actor }) => <ParticipantIcon key={actor.id} actor={actor}/>)}
      {more > 0 && <span className="presence-more">+{more}</span>}
      {myself && <ParticipantIcon actor={myself}/>}
      {unread > 0 && <span className="bar-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
    <div {...popover.panel} className="bar-popover phone-menu" aria-label="People and settings">
      <button type="button" disabled={!share.url} onClick={() => void share.copy()}><Icon name="link"/><span aria-live="polite">{share.feedback === 'copied' ? 'Copied' : 'Copy link'}</span></button>
      <button type="button" onClick={go(() => onMentions(pill.current))}><Icon name="bell"/><span>Mentions</span>{unread > 0 && <b>{unread}</b>}</button>
      <button type="button" onClick={go(() => onPreferences(pill.current))}><Icon name="sliders"/><span>Preferences</span></button>
      <ul>
        {myself && <li><button type="button" onClick={go(onMe)}><ParticipantIcon actor={myself}/><span>{myself.name} <span className="online-you">(you)</span></span></button></li>}
        {others.map(({ actor, working }) => <li key={actor.id}><ParticipantIcon actor={actor}/><span>{actor.name}</span>{working && <span className="online-working">Working…</span>}</li>)}
      </ul>
    </div>
  </>;
}
