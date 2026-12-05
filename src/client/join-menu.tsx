import { useEffect, useRef, useState } from 'react';
import { MAX_NAME_LENGTH, nameProblem, type Board } from '../domain/board';
import { ICON_PACKS, freeIcon, holderOf, packOf, type IconPack } from '../domain/participant-icons';
import { Icon } from './icon';
import { ParticipantIcon, iconUrl } from './participant-icon';

const brandMark = new URL('./assets/frames-mark.svg', import.meta.url).href;
const iconLabel = (icon: string) => { const name = icon.split('/')[1]; return name[0].toUpperCase() + name.slice(1); };

/** What a browser new to the board sees first: it enters once it picks a name nobody uses, with an icon nobody holds. */
export function JoinMenu({ board, me, onJoin }: { board: Board; me: string; onJoin: (name: string, icon: string | undefined) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(''), [chosen, choose] = useState<string | undefined>(), [open, setOpen] = useState(false);
  // The first free icon until the newcomer picks one; a pick someone else takes meanwhile falls back to the next free one.
  const icon = chosen && !holderOf(board.participants, chosen, me) ? chosen : freeIcon(board.participants);
  const [pack, setPack] = useState<IconPack>(() => (icon && packOf(icon)) || 'stamps');
  const trimmed = name.trim(), problem = trimmed ? nameProblem(board, me, trimmed) : undefined;
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="join-menu" aria-label="Join board" onCancel={e => e.preventDefault()}>
    <form className="join-card" autoComplete="off" onSubmit={e => { e.preventDefault(); if (trimmed && !problem) onJoin(trimmed, icon); }}>
      <header className="join-logo"><img src={brandMark} width="40" height="40" alt=""/><span>FRAMES</span></header>
      <div className="join-body">
        <button type="button" className="join-avatar" aria-label="Change icon" aria-expanded={open} aria-controls="join-icons" onClick={() => setOpen(!open)}>
          <ParticipantIcon actor={{ id: me, name: trimmed, kind: 'human', ...(icon ? { icon } : {}) }} size="large"/>
          <span className="join-edit"><Icon name="pen"/></span>
        </button>
        <div className="join-fields">
          <label htmlFor="join-name">Your name</label>
          <input id="join-name" className="join-name" autoFocus maxLength={MAX_NAME_LENGTH} value={name} aria-invalid={!!problem} aria-describedby="join-problem" onChange={e => setName(e.target.value)}/>
          <p id="join-problem" className="join-problem" aria-live="polite">{problem}</p>
          <button type="submit" className="join-submit" disabled={!trimmed || !!problem}>Join board</button>
        </div>
      </div>
      <div id="join-icons" className="join-drawer" data-open={open} inert={!open}><div><div className="join-drawer-inner">
        <div className="join-tabs" role="tablist" aria-label="Icon pack">
          {ICON_PACKS.map(p => <button key={p.id} type="button" role="tab" aria-selected={pack === p.id} onClick={() => setPack(p.id)}>{p.name}</button>)}
        </div>
        <div className="join-picks" role="tabpanel">
          {ICON_PACKS.find(p => p.id === pack)!.icons.map(id => {
            const value = `${pack}/${id}`, holder = holderOf(board.participants, value, me);
            return <button key={value} type="button" className="join-pick" data-icon={value} disabled={!!holder} title={holder?.name}
              aria-label={holder ? `${iconLabel(value)}, used by ${holder.name}` : iconLabel(value)} aria-pressed={!holder && value === icon} onClick={() => choose(value)}>
              <img src={iconUrl(value)} alt="" draggable={false}/>
            </button>;
          })}
        </div>
      </div></div></div>
    </form>
  </dialog>;
}
