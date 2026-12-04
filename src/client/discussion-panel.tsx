import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { hasReaction, PENDING_AUTHOR, REACTION_EMOJIS, referencedObject, type Actor, type Board, type BoardObject, type Discussion, type Message, type ReactionEmoji } from '../domain/board';
import { agentTaskResultPrefix, type AgentTaskProgress, type AgentTaskStatus } from '../domain/agent-task';
import { discussionsOf, hiddenMessages, messageCount, messageParts, messagesOf, originRemoval } from './discussion';
import { ConflictReview, type Resolve } from './conflict-review';

/** What people call a discussion's origin, whether it is on the board or was removed. */
export type OriginName = (type: string, object?: BoardObject) => string;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const closeIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>;
const backIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m15 6-6 6 6 6"/></svg>;
const replyIcon = <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m9 5-6 6 6 6M3 11h11a6 6 0 0 1 6 6v2"/></svg>;
const reactionIcon = <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M9 9h.01M15 9h.01"/></svg>;
const archiveIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v4H3zM5 9v10h14V9M10 13h4"/></svg>;
const restoreIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v4H3zM5 9v10h14V9M12 17v-5M9.5 14.5 12 12l2.5 2.5"/></svg>;
const deleteIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>;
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
export function DiscussionPanel({ board, me, objectId, requestId, revealKey, cleared, name, onSend, onClear, onReact, onClose, onBack, onResolve, onReveal, onRename, onArchive, onDelete }: {
  onArchive: (archived: boolean) => void; onDelete: () => void;
  onRename: () => void; onBack: () => void; board: Board; me: string; objectId: string | null; requestId?: string; revealKey?: string; name: OriginName; onSend: (text: string, replyTo?: string) => void; onClose: () => void;
  onReact: (messageId: string, emoji: ReactionEmoji, active: boolean) => void;
  onResolve: Resolve; onReveal: (objectId: string) => void;
  cleared: ReadonlySet<string>; onClear: (messageIds: string[]) => Promise<void>;
}) {
  const hidden = hiddenMessages(board, cleared, requestId);
  const discussions = discussionsOf(board, objectId), written = messagesOf(board, objectId), messages = written.filter(message => !hidden.has(message.id));
  const { removal, title } = originOf(board, objectId, discussions, name), list = useRef<HTMLOListElement>(null);
  const progress = useAgentProgress(board.id, objectId);
  const field = useRef<HTMLTextAreaElement>(null), revealSent = useRef(false), [replyId, setReplyId] = useState<string>();
  const messagesById = new Map(messages.map(message => [message.id, message]));
  // A new reply still quotes what it answers, even when that was cleared.
  const quotable = new Map(written.map(message => [message.id, message]));
  const [clearing, setClearing] = useState<string[]>(), [deleting, setDeleting] = useState(false);
  const archived = discussions.find(d => d.archived)?.archived, running = messages.some(m => ['queued', 'active'].includes(progress.get(m.id)?.status ?? ''));
  const results = new Map(board.history.flatMap(entry => {
    const result = entry.id.startsWith(agentTaskResultPrefix) && messagesById.get(entry.id);
    return entry.taskId && messagesById.has(entry.taskId) && result ? [[entry.taskId, result] as const] : [];
  }));
  const resultIds = new Set([...results.values()].map(message => message.id));
  const who = (id: string) => id === PENDING_AUTHOR ? 'You' : board.participants[id]?.name ?? 'Someone';
  const replyTarget = replyId ? messagesById.get(replyId) : undefined;
  function selectReply(id?: string) {
    setReplyId(id);
    field.current?.focus();
  }
  const children = new Map<string, Message[]>();
  for (const message of messages) {
    if (!message.replyTo || !messagesById.has(message.replyTo) || resultIds.has(message.id)) continue;
    const branch = children.get(message.replyTo) ?? [];
    branch.push(message); children.set(message.replyTo, branch);
  }
  function jumpTo(id: string) {
    const target = list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    let parent = target?.parentElement;
    while (parent && parent !== list.current) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
      parent = parent.parentElement;
    }
    target?.scrollIntoView({ block: 'nearest' });
    target?.focus({ preventScroll: true });
  }
  const quote = (message: Message) => <ReplyQuote message={message} who={who} onJump={jumpTo}/>;
  const controls = (message: Message) => <MessageActions
    onReply={() => selectReply(message.id)} onReact={emoji => onReact(message.id, emoji, !hasReaction(message, emoji, me))}/>;
  const reactions = (message: Message) => <MessageReactions message={message} me={me} who={who}
    onReact={(emoji, active) => onReact(message.id, emoji, active)}/>;
  useEffect(() => {
    if (!requestId || revealSent.current) list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    revealSent.current = false;
  }, [messages.length, requestId]);
  useEffect(() => {
    if (requestId) jumpTo(requestId);
  }, [requestId, revealKey]);
  function renderBranch(id: string): ReactNode {
    const replies = children.get(id);
    if (!replies?.length) return null;
    const count = (parent: string): number => (children.get(parent) ?? []).reduce((total, reply) => total + 1 + count(reply.id) + (results.has(reply.id) ? count(results.get(reply.id)!.id) : 0), 0);
    const total = count(id);
    return <details className="discussion-branch" open>
      <summary onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); }}>{total} {total === 1 ? 'reply' : 'replies'}</summary>
      <ol>{replies.map(renderMessage)}</ol>
    </details>;
  }
  function renderMessage(message: Message): ReactNode {
    const task = progress.get(message.id), result = results.get(message.id);
    const proposer = board.history.find(entry => entry.taskId === message.id &&
      (entry.conflicts?.length || entry.effects.some(effect => effect.reviewText)))?.actorId;
    const agent = result ? who(result.authorId) : task?.agentName ?? (proposer && who(proposer));
    const answered = message.replyTo ? quotable.get(message.replyTo) : undefined;
    return <li key={message.id}><article className="discussion-message" data-message-id={message.id} aria-label={`${who(message.authorId)}, ${when(message.createdAt)}`}
      tabIndex={-1}>
      <header><strong>{who(message.authorId)}</strong><time dateTime={message.createdAt}>{when(message.createdAt)}</time>{controls(message)}</header>
      {answered && quote(answered)}
      <p>{messageParts(message, board).map((part, i) => part.mention ? <span key={i} className="mention">{part.text}</span> : part.text)}</p>
      {reactions(message)}
      {agent && <div className="discussion-task">
        <section className="discussion-message" aria-label={agent} data-message-id={result?.id} tabIndex={result ? -1 : undefined}>
          <header><strong>{agent}</strong>{task && <span role="status">{taskStatus[task.status]}</span>}{result && controls(result)}</header>
          {(result || task?.error) && <p>{result?.text ?? task?.error?.message}</p>}
          {result && reactions(result)}
        </section>
        {result && renderBranch(result.id)}
        <ConflictReview board={board} taskId={message.id} agentName={agent} onResolve={onResolve} onReveal={onReveal}/>
      </div>}
    </article>{renderBranch(message.id)}</li>;
  }
  return <aside className="discussion-panel" aria-label="Discussion" onKeyDown={e => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (replyTarget) selectReply(); else onClose();
  }}>
    <header className="discussion-header with-back">
      <button className="icon-button" aria-label="Object discussions" title="Object discussions" onClick={onBack}>{objectId === null ? listIcon : backIcon}</button>
      <h2>{objectId === null || removal ? title : <button className="object-name" aria-label={`Rename ${title}`} onClick={onRename}>{title}</button>}</h2>
      {objectId !== null && discussions.length > 0 && <>
        {!removal && (archived
          ? <button className="icon-button" aria-label="Restore discussion" title="Restore discussion" onClick={() => onArchive(false)}>{restoreIcon}</button>
          : <button className="icon-button" aria-label="Archive discussion" title="Archive discussion" onClick={() => onArchive(true)}>{archiveIcon}</button>)}
        {/* A running request answers into this discussion, so it stays until the request ends. */}
        <button className="icon-button" aria-label="Delete discussion" title="Delete discussion" disabled={running} onClick={() => setDeleting(true)}>{deleteIcon}</button>
      </>}
      <button className="icon-button" aria-label="Close discussion" onClick={onClose}>{closeIcon}</button>
    </header>
    {!removal && archived && <p className="discussion-archived">Archived by {who(archived.by)} · <time dateTime={archived.at}>{when(archived.at)}</time></p>}
    {removal && <p className="discussion-removed">{removal.by ? <>Removed by {who(removal.by)} · <time dateTime={removal.at}>{when(removal.at)}</time></> : 'Removed'}</p>}
    <ol ref={list} className="discussion-messages">
      {objectId !== null && <ConflictReview board={board} objectId={objectId} onResolve={onResolve} onReveal={onReveal}/>}
      {messages.filter(message => !resultIds.has(message.id) && (!message.replyTo || !messagesById.has(message.replyTo))).map(renderMessage)}
    </ol>
    <Composer participants={board.participants} field={field} autoFocus={!requestId && (objectId === null || !messages.length)}
      reply={replyTarget && <>{quote(replyTarget)}<button type="button" className="icon-button" aria-label="Cancel reply" onClick={() => selectReply()}>{closeIcon}</button></>}
      onSend={text => { revealSent.current = true; onSend(text, replyTarget?.id); setReplyId(undefined); }}
      onClear={() => {
        // A running request stays, so its outcome is not lost.
        const ids = messages.filter(m => !['queued', 'active'].includes(progress.get(m.id)?.status ?? '')).map(m => m.id);
        if (ids.length) setClearing(ids);
      }}/>
    {deleting && <Confirm question={`Delete ${title} discussion for everyone?`} action="Delete" onConfirm={async () => onDelete()} onClose={() => setDeleting(false)}/>}
    {clearing && <Confirm question={`Clear ${title} for you?`} action="Clear" onConfirm={async () => { await onClear(clearing); setReplyId(undefined); }}
      onClose={() => {
        setClearing(undefined);
        // Edge leaves the box the dialog hands focus back to deaf to typing until it is focused afresh.
        field.current?.blur(); field.current?.focus();
      }}/>}
  </aside>;
}

function Confirm({ question, action, onConfirm, onClose }: { question: string; action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), [state, setState] = useState<'saving' | 'failed'>();
  useEffect(() => { dialog.current?.showModal(); }, []);
  // Close the modal before it unmounts, so focus can return to the message box.
  const close = () => { dialog.current?.close(); onClose(); };
  return <dialog ref={dialog} aria-label={question} onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
    <div className="clear-discussion">
      <p>{question}</p>
      {state === 'failed' && <p role="alert">That did not work. Try again.</p>}
      <button type="button" autoFocus onClick={close}>Cancel</button>
      <button type="button" className="primary" disabled={state === 'saving'} onClick={() => { setState('saving'); onConfirm().then(close, () => setState('failed')); }}>{action}</button>
    </div>
  </dialog>;
}

function ReplyQuote({ message, who, onJump }: { message: Message; who: (id: string) => string; onJump: (id: string) => void }) {
  return <button type="button" className="message-quote" onClick={() => onJump(message.id)}>
    <strong>{who(message.authorId)}</strong>
    <span>{message.text}</span>
  </button>;
}

function MessageActions({ onReply, onReact }: { onReply: () => void; onReact: (emoji: ReactionEmoji) => void }) {
  const [open, setOpen] = useState(false), trigger = useRef<HTMLButtonElement>(null), first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) first.current?.focus(); }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return <div className="message-actions" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }} onKeyDown={e => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    close();
  }}>
    <button type="button" className="icon-button" aria-label="Reply" title="Reply" onClick={onReply}>{replyIcon}</button>
    <button type="button" className="icon-button" ref={trigger} aria-label="Add reaction" title="Add reaction" aria-expanded={open}
      onClick={() => setOpen(value => !value)}>{reactionIcon}</button>
    {open && <div className="message-reaction-picker" role="group" aria-label="Reactions">
      {REACTION_EMOJIS.map((emoji, index) => <button key={emoji} type="button" ref={index === 0 ? first : undefined}
        onClick={() => { onReact(emoji); close(); }}>{emoji}</button>)}
    </div>}
  </div>;
}

function MessageReactions({ message, me, who, onReact }: {
  message: Message; me: string; who: (id: string) => string; onReact: (emoji: ReactionEmoji, active: boolean) => void;
}) {
  const [expanded, setExpanded] = useState<ReactionEmoji>();
  const visible = message.reactions?.find(reaction => reaction.emoji === expanded);
  if (!message.reactions?.length) return null;
  return <div className="message-reactions" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(undefined);
  }} onKeyDown={e => {
    if (e.key !== 'Escape' || !visible) return;
    e.stopPropagation();
    setExpanded(undefined);
  }}>
    {message.reactions.map(({ emoji, participantIds }) => {
      const active = participantIds.includes(me), count = participantIds.length;
      return <span className="message-reaction" key={emoji}>
        <button type="button" aria-pressed={active} aria-label={`${active ? 'Remove' : 'Add'} ${emoji} reaction`}
          onClick={e => {
            if (active && count === 1) e.currentTarget.closest<HTMLElement>('[data-message-id]')?.focus();
            onReact(emoji, !active);
          }}>{emoji}</button>
        <button type="button" aria-expanded={expanded === emoji} aria-label={`${count} ${count === 1 ? 'reaction' : 'reactions'} with ${emoji}`}
          onClick={() => setExpanded(value => value === emoji ? undefined : emoji)}>{count}</button>
      </span>;
    })}
    {visible && <div className="message-reactors" role="group" aria-label="People who reacted" aria-live="polite">{visible.participantIds.map(who).join(' · ')}</div>}
  </div>;
}

/** The `@` query being typed at the caret, and where it starts. */
function mentionQuery(value: string, caret: number): { start: number; query: string } | undefined {
  const match = /(?:^|\s)@([^@\n]{0,40})$/.exec(value.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1] } : undefined;
}

function Composer({ participants, onSend, onClear, autoFocus, field, reply }: {
  participants: Record<string, Actor>; onSend: (text: string) => void; onClear: () => void; autoFocus: boolean; field: RefObject<HTMLTextAreaElement | null>; reply?: ReactNode;
}) {
  const [value, setValue] = useState(''), [caret, setCaret] = useState(0), [active, setActive] = useState(0);
  const typed = mentionQuery(value, caret);
  const options = typed ? Object.values(participants).filter(p => p.name.toLowerCase().startsWith(typed.query.toLowerCase()) && p.name !== typed.query).slice(0, 8) : [];
  const listbox = useRef(`mentions-${crypto.randomUUID()}`).current;
  // After the menu that opened the panel hands focus back, a new discussion starts in the message box.
  useEffect(() => { if (autoFocus) requestAnimationFrame(() => field.current?.focus()); }, [autoFocus, field]);
  function pick(actor: Actor) {
    if (!typed) return;
    const inserted = `@${actor.name} `, next = value.slice(0, typed.start) + inserted + value.slice(caret), at = typed.start + inserted.length;
    setValue(next); setCaret(at); setActive(0);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(at, at); });
  }
  function send() {
    if (!value.trim()) return;
    if (value.trim().toLowerCase() === '/clear') onClear(); else onSend(value);
    setValue(''); setCaret(0);
  }
  function keys(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setActive(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return; }
    if (options.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); pick(options[Math.min(active, options.length - 1)]); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  }
  return <form className="discussion-composer" onSubmit={e => { e.preventDefault(); send(); }}>
    {reply && <div className="composer-reply">{reply}</div>}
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
export function DiscussionList({ board, cleared, name, onOpen, onClose, onBack }: {
  board: Board; cleared: ReadonlySet<string>; name: OriginName; onOpen: (objectId: string) => void; onClose: () => void; onBack: () => void;
}) {
  const origins = [...new Set(board.discussions.map(d => d.origin.objectId).filter(objectId => objectId !== null))];
  const hidden = hiddenMessages(board, cleared);
  // Conversations about removed objects and archived ones wait in one collapsed group.
  const settled = (objectId: string) => !board.objects.some(o => o.id === objectId) || discussionsOf(board, objectId).every(d => d.archived);
  const active = origins.filter(objectId => !settled(objectId)), archived = origins.filter(settled);
  const row = (objectId: string) => {
    const discussions = discussionsOf(board, objectId), { removal, title } = originOf(board, objectId, discussions, name);
    return <li key={objectId}><button onClick={() => onOpen(objectId)}>
      <span className="discussion-origin"><strong>{title}</strong></span>
      <span className="discussion-count">{removal ? 'Removed · ' : ''}{messageCount(board, objectId, hidden)}</span>
    </button></li>;
  };
  return <aside className="discussion-panel" aria-label="Discussions" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <header className="discussion-header with-back">
      <button className="icon-button" aria-label="Board discussion" title="Board discussion" onClick={onBack} autoFocus>{backIcon}</button>
      <h2>Object discussions</h2>
      <button className="icon-button" aria-label="Close discussions" onClick={onClose}>{closeIcon}</button>
    </header>
    <div className="discussion-lists">
      <ul className="discussion-index">{active.map(row)}</ul>
      {archived.length > 0 && <details className="discussion-archive" aria-label="Archived">
        <summary>Archived<span className="discussion-count">{archived.length}</span></summary>
        <ul className="discussion-index">{archived.map(row)}</ul>
      </details>}
    </div>
  </aside>;
}
