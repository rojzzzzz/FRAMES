import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { PENDING_AUTHOR, referencedObject, type Actor, type Board, type BoardObject, type Discussion } from '../domain/board';
import { agentTaskResultPrefix, type AgentTaskProgress, type AgentTaskStatus } from '../domain/agent-task';
import { discussionsOf, messageCount, messageParts, messagesOf, originRemoval } from './discussion';
import { ConflictReview, type Resolve } from './conflict-review';

/** What people call a discussion's origin, whether it is on the board or was removed. */
export type OriginName = (type: string, object?: BoardObject) => string;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const closeIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>;
const backIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m15 6-6 6 6 6"/></svg>;
const listIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>;
const taskStatus: Record<AgentTaskStatus, string> = {
  queued: 'Queued', active: 'Active', completed: 'Completed', interrupted: 'Interrupted', failed: 'Failed',
};

function useAgentProgress(boardId: string, objectId: string | null) {
  const [progress, setProgress] = useState<AgentTaskProgress[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ board: boardId, ...(objectId === null ? { scope: 'board' } : { object: objectId }) });
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api/agent-task-progress?${params}`, { signal: controller.signal });
        if (response.status === 204 || response.status === 409) {
          setProgress([]);
          return;
        }
        if (response.ok) setProgress(await response.json());
      } catch { /* The next poll reconnects. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 500);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [boardId, objectId]);
  return new Map(progress.map(task => [task.requestId, task]));
}

function originOf(board: Board, objectId: string | null, discussions: Discussion[], name: OriginName) {
  if (objectId === null) return { title: 'Board discussion', removal: undefined };
  const object = board.objects.find(o => o.id === objectId), removal = object ? undefined : originRemoval(board, discussions[0]);
  return { removal, title: name(object?.type ?? discussions[0]?.origin.type ?? 'object', object ?? referencedObject(board, objectId)) };
}

/** The open board or object discussion and its message composer. */
export function DiscussionPanel({ board, objectId, requestId, name, onSend, onClose, onBack, onResolve, onReveal, onRename }: {
  onRename: () => void; onBack: () => void; board: Board; objectId: string | null; requestId?: string; name: OriginName; onSend: (text: string) => void; onClose: () => void;
  onResolve: Resolve; onReveal: (objectId: string) => void;
}) {
  const discussions = discussionsOf(board, objectId), messages = messagesOf(board, objectId);
  const { removal, title } = originOf(board, objectId, discussions, name), list = useRef<HTMLOListElement>(null);
  const selectedRequest = useRef<HTMLElement>(null), progress = useAgentProgress(board.id, objectId);
  const messagesById = new Map(messages.map(message => [message.id, message]));
  const results = new Map(board.history.flatMap(entry => {
    const result = entry.id.startsWith(agentTaskResultPrefix) && messagesById.get(entry.id);
    return entry.taskId && result ? [[entry.taskId, result] as const] : [];
  }));
  const resultIds = new Set([...results.values()].map(message => message.id));
  const who = (id: string) => id === PENDING_AUTHOR ? 'You' : board.participants[id]?.name ?? 'Someone';
  useEffect(() => {
    if (!requestId) list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, requestId]);
  useEffect(() => {
    selectedRequest.current?.scrollIntoView({ block: 'nearest' });
    selectedRequest.current?.focus({ preventScroll: true });
  }, [requestId]);
  return <aside className="discussion-panel" aria-label="Discussion" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <header className="discussion-header with-back">
      <button className="icon-button" aria-label="Object discussions" title="Object discussions" onClick={onBack}>{objectId === null ? listIcon : backIcon}</button>
      <h2>{objectId === null || removal ? title : <button className="object-name" aria-label={`Rename ${title}`} onClick={onRename}>{title}</button>}</h2>
      <button className="icon-button" aria-label="Close discussion" onClick={onClose}>{closeIcon}</button>
    </header>
    {removal && <p className="discussion-removed">{removal.by ? <>Removed by {who(removal.by)} · <time dateTime={removal.at}>{when(removal.at)}</time></> : 'Removed'}</p>}
    <ol ref={list} className="discussion-messages">
      {messages.filter(message => !resultIds.has(message.id)).map(message => {
        const task = progress.get(message.id), result = results.get(message.id);
        const proposer = board.history.find(entry => entry.taskId === message.id && entry.conflicts?.length)?.actorId;
        const agent = result ? who(result.authorId) : task?.agentName ?? (proposer && who(proposer));
        return <li key={message.id}><article aria-label={`${who(message.authorId)}, ${when(message.createdAt)}`}
          ref={message.id === requestId ? selectedRequest : undefined} tabIndex={message.id === requestId ? -1 : undefined}>
          <header><strong>{who(message.authorId)}</strong><time dateTime={message.createdAt}>{when(message.createdAt)}</time></header>
          <p>{messageParts(message, board).map((part, i) => part.mention ? <span key={i} className="mention">{part.text}</span> : part.text)}</p>
          {agent && <div className="discussion-task">
            <header><strong>{agent}</strong>{task && <span role="status">{taskStatus[task.status]}</span>}</header>
            {(result || task?.error) && <p>{result?.text ?? task?.error?.message}</p>}
            <ConflictReview board={board} taskId={message.id} agentName={agent} onResolve={onResolve} onReveal={onReveal}/>
          </div>}
        </article></li>;
      })}
    </ol>
    <Composer participants={board.participants} onSend={onSend} autoFocus={!requestId && (objectId === null || !messages.length)}/>
  </aside>;
}

/** The `@` query being typed at the caret, and where it starts. */
function mentionQuery(value: string, caret: number): { start: number; query: string } | undefined {
  const match = /(?:^|\s)@([^@\n]{0,40})$/.exec(value.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1] } : undefined;
}

function Composer({ participants, onSend, autoFocus }: { participants: Record<string, Actor>; onSend: (text: string) => void; autoFocus: boolean }) {
  const [value, setValue] = useState(''), [caret, setCaret] = useState(0), [active, setActive] = useState(0), field = useRef<HTMLTextAreaElement>(null);
  const typed = mentionQuery(value, caret);
  const options = typed ? Object.values(participants).filter(p => p.name.toLowerCase().startsWith(typed.query.toLowerCase()) && p.name !== typed.query).slice(0, 8) : [];
  const listbox = useRef(`mentions-${crypto.randomUUID()}`).current;
  // After the menu that opened the panel hands focus back, a new discussion starts in the message box.
  useEffect(() => { if (autoFocus) requestAnimationFrame(() => field.current?.focus()); }, [autoFocus]);
  function pick(actor: Actor) {
    if (!typed) return;
    const inserted = `@${actor.name} `, next = value.slice(0, typed.start) + inserted + value.slice(caret), at = typed.start + inserted.length;
    setValue(next); setCaret(at); setActive(0);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(at, at); });
  }
  function send() {
    if (!value.trim()) return;
    onSend(value); setValue(''); setCaret(0);
  }
  function keys(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setActive(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return; }
    if (options.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); pick(options[Math.min(active, options.length - 1)]); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  }
  return <form className="discussion-composer" onSubmit={e => { e.preventDefault(); send(); }}>
    {options.length > 0 && <ul id={listbox} role="listbox" aria-label="Mention" className="mention-options">
      {options.map((actor, i) => <li key={actor.id} id={`${listbox}-${i}`} role="option" aria-selected={i === active} onPointerDown={e => { e.preventDefault(); pick(actor); }}>{actor.name}</li>)}
    </ul>}
    <textarea ref={field} aria-label="Message" rows={2} maxLength={10_000} value={value}
      role="combobox" aria-expanded={options.length > 0} aria-controls={listbox} aria-autocomplete="list" aria-activedescendant={options.length ? `${listbox}-${Math.min(active, options.length - 1)}` : undefined}
      onChange={e => { setValue(e.target.value); setCaret(e.target.selectionStart); setActive(0); }} onSelect={e => setCaret(e.currentTarget.selectionStart)} onKeyDown={keys}/>
    <button type="submit" className="primary" disabled={!value.trim()}>Send</button>
  </form>;
}

/** Every discussion on the board, including those whose object was removed. */
export function DiscussionList({ board, name, onOpen, onClose, onBack }: {
  board: Board; name: OriginName; onOpen: (objectId: string) => void; onClose: () => void; onBack: () => void;
}) {
  const origins = [...new Set(board.discussions.map(d => d.origin.objectId).filter(objectId => objectId !== null))];
  return <aside className="discussion-panel" aria-label="Discussions" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <header className="discussion-header with-back">
      <button className="icon-button" aria-label="Board discussion" title="Board discussion" onClick={onBack} autoFocus>{backIcon}</button>
      <h2>Object discussions</h2>
      <button className="icon-button" aria-label="Close discussions" onClick={onClose}>{closeIcon}</button>
    </header>
    <ul className="discussion-index">
      {origins.map(objectId => {
        const discussions = discussionsOf(board, objectId), { removal, title } = originOf(board, objectId, discussions, name);
        return <li key={objectId}><button onClick={() => onOpen(objectId)}>
          <span className="discussion-origin"><strong>{title}</strong></span>
          <span className="discussion-count">{removal ? 'Removed · ' : ''}{messageCount(board, objectId)}</span>
        </button></li>;
      })}
    </ul>
  </aside>;
}
