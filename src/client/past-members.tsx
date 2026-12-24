import { useEffect, useRef, useState } from 'react';
import type { Actor } from '../domain/board';
import { Icon } from './icon';
import { ParticipantIcon } from './participant-icon';
import { confirmQuestion, keptText, lastSeenText, removedText } from './past-members-text';

/** What the host answers: who is connected, and everyone else on the member list with when they were last here. */
type MemberView = { online: string[]; past: { id: string; lastSeen?: string }[] };
type Removal = MemberView & { removed: string[]; kept: string[] };
type Participants = Record<string, Actor>;

const TOAST_MS = 2600;

async function answered<T>(response: Response): Promise<T> {
  if (response.ok) return await response.json() as T;
  const { error } = await response.json() as { error?: unknown };
  throw new Error(typeof error === 'string' ? error : response.statusText);
}
const listMembers = async (boardId: string) => answered<MemberView>(await fetch('/api/members', { headers: { 'X-Frames-Board': boardId }, cache: 'no-store' }));
const removeMembers = async (boardId: string, ids: string[]) =>
  answered<Removal>(await fetch('/api/members/remove', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId }, body: JSON.stringify({ ids }) }));

/** The people an answer names who are on this board. */
const onBoard = <T extends { id: string }>(members: T[], participants: Participants) =>
  members.flatMap(member => { const actor = participants[member.id]; return actor ? [{ ...member, actor }] : []; });

/**
 * The Host's way to take past members off the member list: the Preferences row with how many there are, the Past members
 * dialog and the message once they are removed. `open` is whether Preferences shows, which is when the count is asked for.
 */
export function usePastMembers({ host, open, boardId, participants, dismiss }: { host: boolean; open: boolean; boardId: string; participants: Participants; dismiss: () => void }) {
  const [view, setView] = useState<MemberView>(), [showing, setShowing] = useState(false), [toast, setToast] = useState('');
  useEffect(() => {
    if (!host || !open) return;
    let current = true;
    listMembers(boardId).then(next => { if (current) setView(next); }, () => { if (current) setView(undefined); });
    return () => { current = false; };
  }, [host, open, boardId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  const count = view ? onBoard(view.past, participants).length : 0;
  const row = host && <>
    <div className="preference-separator"/>
    <button type="button" className="preference-link preference-danger" disabled={!count} aria-label={count ? `Remove past members, ${count}` : 'Remove past members'}
      onClick={() => { dismiss(); setShowing(true); }}>
      <span><Icon name="user-minus"/>Remove past members</span>{count > 0 && <span className="preference-count">{count}</span>}</button>
  </>;
  const overlays = host && <>
    {showing && view && <PastMembersDialog boardId={boardId} participants={participants} initial={view}
      message={toast} onView={setView} onRemoved={removed => setToast(removedText(removed))} onClose={() => setShowing(false)}/>}
    <div className="toast" role="status">{showing ? '' : toast}</div>
  </>;
  return { row, overlays };
}

/** Choose who to remove, then confirm. Whoever is online cannot be chosen, and whoever reconnects meanwhile is kept. */
function PastMembersDialog({ boardId, participants, initial, message, onView, onRemoved, onClose }: {
  boardId: string; participants: Participants; initial: MemberView; message: string; onView: (view: MemberView) => void; onRemoved: (count: number) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState(initial), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [kept, setKept] = useState(''), [problem, setProblem] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const past = onBoard(view.past, participants), online = onBoard(view.online.map(id => ({ id })), participants);
  const selected = past.filter(member => chosen.has(member.id)), now = Date.now();
  const close = () => { dialog.current?.close(); onClose(); };
  const choose = (id: string, on: boolean) => setChosen(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });

  async function remove() {
    setBusy(true); setProblem('');
    try {
      const { removed, kept: stayed, ...next } = await removeMembers(boardId, selected.map(member => member.id));
      setView(next); onView(next); setChosen(new Set()); setConfirming(false);
      if (removed.length) onRemoved(removed.length);
      if (stayed.length) setKept(keptText(stayed.map(id => participants[id]?.name ?? 'Someone')));
      else close();
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  const title = confirming ? confirmQuestion(selected.length) : 'Past members';
  // The board behind takes no keys, copies or pastes while the dialog is open.
  return <dialog ref={dialog} className="past-members" aria-label={title} onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => event.stopPropagation()} onPaste={event => event.stopPropagation()} onCopy={event => event.stopPropagation()}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="past-card">
      <h2>{title}</h2>
      {confirming ? <>
        <ul className="past-faces">{selected.map(member => <li key={member.id} title={member.actor.name} aria-label={member.actor.name}><ParticipantIcon actor={member.actor}/></li>)}</ul>
        <p>They leave the member list and @ suggestions. Their notes, drawings and messages stay, with their name.</p>
        <p>If they open the Share link again, they come back as themselves.</p>
        {problem && <p className="past-problem" role="alert">{problem}</p>}
        <div className="past-actions">
          {/* Focus stays in the dialog between steps, so no key reaches the board behind it. */}
          <button type="button" autoFocus disabled={busy} onClick={() => { setConfirming(false); setProblem(''); }}>Back</button>
          <button type="button" className="danger-action" disabled={busy || !selected.length} onClick={() => void remove()}>Remove</button>
        </div>
      </> : <>
        {kept && <p className="past-kept">{kept}</p>}
        <label className="past-all"><input type="checkbox" disabled={!past.length} checked={past.length > 0 && selected.length === past.length}
          onChange={event => { setKept(''); setChosen(new Set(event.target.checked ? past.map(member => member.id) : [])); }}/>Select all</label>
        <ul className="past-list">
          {past.map(member => <li key={member.id}><label className="past-row">
            <input type="checkbox" checked={chosen.has(member.id)} onChange={event => { setKept(''); choose(member.id, event.target.checked); }}/>
            <ParticipantIcon actor={member.actor}/><span className="past-name">{member.actor.name}</span> <span className="past-seen">{lastSeenText(member.lastSeen, now)}</span>
          </label></li>)}
          {online.map(member => <li key={member.id}><div className="past-row" data-online="true">
            <span/><ParticipantIcon actor={member.actor}/><span className="past-name">{member.actor.name}</span> <span className="past-seen">Online</span>
          </div></li>)}
        </ul>
        <div className="past-actions">
          <button type="button" autoFocus onClick={close}>Cancel</button>
          <button type="button" className="danger-action" disabled={!selected.length} onClick={() => setConfirming(true)}>{selected.length ? `Remove ${selected.length}` : 'Remove'}</button>
        </div>
      </>}
    </div>
    {/* The page behind a modal dialog is dimmed and unread, so a message shown while it stays open belongs inside it. */}
    <div className="toast" role="status">{message}</div>
  </dialog>;
}
