import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { DEFAULT_FOLDER_NAME, hasReaction, objectName, PENDING_AUTHOR, REACTION_EMOJIS, type Actor, type Area, type Board, type Message, type ReactionEmoji } from '../domain/board';
import type { AgentTaskProgress, AgentTaskStatus } from '../domain/agent-task';
import { agentResultText, areaLabel, discussionsOf, discussionThread, hasReply, messageParts, originOf, type MessagePart, type OriginName, type ThreadMessage } from './discussion';
import { DiscussionList, type Naming } from './discussion-list';
import { useClosedFolders } from './folder-state';
import { ContextMenu, MenuChoice, MenuItem, Separator } from './menu';
import { ConflictReview, type Resolve } from './conflict-review';
import { ParticipantIcon } from './participant-icon';
import { usePanelWidth } from './panel-edge';
import { Icon } from './icon';
import { boardPaint } from './theme';
import { ObjectLinks } from './object-links';
import { mentionPresence, mentionSuggestions, unansweredText } from './past-members-text';
import { useOnlineIds, usePastIds } from './poll-ids';
import { useAgentNames } from './object-actions';
import { boardAgents } from './object-runs';

export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/** Message text with each mention highlighted. */
export function MessageText({ parts }: { parts: MessagePart[] }) {
  return parts.map((part, i) => part.mention ? <span key={i} className="mention">{part.text}</span> : part.text);
}
const closeIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>;
const replyIcon = <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m9 5-6 6 6 6M3 11h11a6 6 0 0 1 6 6v2"/></svg>;
const reactionIcon = <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M9 9h.01M15 9h.01"/></svg>;
const circleIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4.5c5 0 8.5 2.6 8.5 6.4S17 17.5 12 17.5 3.5 15 3.5 11 7 4.5 12 4.5z" strokeDasharray="3.6 3"/><path d="M15 17.2l2.2 3.3"/></svg>;
const areaIcon = <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4c5 0 9 2.7 9 6.6S17 17 12 17s-9-2.6-9-6.4S7 4 12 4z" strokeDasharray="3.5 3.2"/></svg>;
const removeAreaIcon = <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>;
const archiveIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v4H3zM5 9v10h14V9M10 13h4"/></svg>;
const restoreIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v4H3zM5 9v10h14V9M12 17v-5M9.5 14.5 12 12l2.5 2.5"/></svg>;
const deleteIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>;
const listIcon = <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>;
const taskStatus: Record<AgentTaskStatus, string> = {
  queued: 'Queued', active: 'Active', completed: 'Completed', interrupted: 'Interrupted', failed: 'Failed',
};

const noProgress: AgentTaskProgress[] = [];
/** The host's progress on agent runs. The same array and map are returned until the host says something else, so polls that change nothing draw nothing. */
function useAgentProgress(boardId: string, objectId: string | null) {
  const [progress, setProgress] = useState(noProgress);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ board: boardId, ...(objectId === null ? { scope: 'board' } : { object: objectId }) });
    let timer: ReturnType<typeof setTimeout>, answered = '', seen: string | null = null;
    async function poll() {
      // The host holds a request that has seen the latest progress until a run moves on, so the next is asked at once.
      let pause = 500;
      try {
        const response = await fetch(`/api/agent-task-progress?${params}${seen === null ? '' : `&seen=${seen}`}`, { signal: controller.signal });
        if (response.status === 204 || response.status === 409) {
          setProgress(noProgress);
          return;
        }
        if (response.ok) {
          const body = await response.text();
          if (body !== answered) { setProgress(JSON.parse(body)); answered = body; }
          seen = response.headers.get('X-Frames-Progress');
          if (seen !== null) pause = 0;
        }
      } catch { seen = null; /* The next poll reconnects. */ }
      if (!controller.signal.aborted) timer = setTimeout(() => { void poll(); }, pause);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [boardId, objectId]);
  return useMemo(() => new Map(progress.map(task => [task.requestId, task])), [progress]);
}

type DiscussionProps = {
  onPreviewObject: (id: string) => void; onFollowObject: (id: string) => void;
  onArchive: (archived: boolean) => void; onDelete: () => void;
  /** Adds a folder and returns its identity. */
  onCreateFolder: (name: string) => string; onRenameFolder: (folderId: string, name: string) => void; onDeleteFolder: (folderId: string) => void;
  onMove: (objectId: string, folderId: string | null) => void;
  compact: boolean; onCompact: (compact: boolean) => void;
  onRename: () => void; onOpen: (id: string | null) => void; board: Board; me: string; objectId: string | null;
  joined: boolean; requestId?: string | undefined; revealKey?: string | undefined; name: OriginName;
  /** `composed` marks the message written in the box, which takes the attached area with it; a quick reply does not. */
  onSend: (text: string, replyTo?: string, composed?: boolean) => void; onClose: () => void;
  onReact: (messageId: string, emoji: ReactionEmoji, active: boolean) => void;
  onResolve: Resolve; onReveal: (objectId: string) => void;
  cleared: ReadonlySet<string>; onClear: (messageIds: string[]) => Promise<void>;
  circle: ComposerCircle;
  /** On a phone the panel is a page of its own with one way back: through the list when `listed` says it was opened from there. */
  phone: boolean; listed: 'open' | 'behind' | undefined; onList: () => void;
};
/** Circling part of the board for the message being written. */
type ComposerCircle = {
  circling: boolean; onToggle: () => void;
  /** The area attached to the message being written, and what to call it. */
  area: Area | undefined; label: string | undefined; onRemove: () => void;
  /** Shows the area sent with a message on the board again; `showing` while it does. */
  onShow: (area: Area) => void; showing: boolean;
};
type Draft = { text: string; replyId: string | undefined };

/** Keep unsent messages local to this panel, separate from the board and each other. */
export function DiscussionPanel(props: DiscussionProps) {
  const [drafts, setDrafts] = useState(() => new Map<string | null, Draft>());
  const id = props.objectId;
  function remember(draft?: Draft) {
    setDrafts(previous => {
      const next = new Map(previous);
      if (draft?.text || draft?.replyId) next.set(id, draft);
      else next.delete(id);
      return next;
    });
  }
  return <Conversation key={id === null ? props.listed === 'open' ? 'list' : 'board' : 'object-' + id} {...props}
    draft={drafts.get(id)} remember={remember} onDelete={() => { remember(); props.onDelete(); }}/>;
}

function Conversation({ board, me, joined, objectId, requestId, revealKey, cleared, name, onSend, onClear, onReact, onClose, onOpen, compact, onCompact,
  onResolve, onReveal, onPreviewObject, onFollowObject,
  onRename, onArchive, onDelete, onCreateFolder, onRenameFolder, onDeleteFolder, onMove, circle, phone, listed, onList, draft, remember }: DiscussionProps & {
  draft: Draft | undefined; remember: (draft?: Draft) => void;
}) {
  const progress = useAgentProgress(board.id, objectId), { style, edge } = usePanelWidth();
  const { roots, messages, clearable, running } = discussionThread(board, objectId, { cleared, progress, requestId });
  const discussions = discussionsOf(board, objectId);
  const { removal, title } = originOf(board, objectId, discussions, name), list = useRef<HTMLOListElement>(null);
  const object = board.objects.find(o => o.id === objectId);
  const field = useRef<HTMLTextAreaElement>(null), revealSent = useRef(false);
  const replyId = draft?.replyId;
  const [clearing, setClearing] = useState<string[]>(), [deleting, setDeleting] = useState(false);
  const archived = discussions.find(d => d.archived)?.archived;
  const who = (id: string) => id === PENDING_AUTHOR ? 'You' : board.participants[id]?.name ?? 'Someone';
  // The agents on now: one renamed or turned off stays a participant for what it wrote, and nothing new is sent to it.
  const agentsOn = new Set(boardAgents(board, useAgentNames()).map(actor => actor.id));
  const replyTarget = replyId ? messages.find(message => message.id === replyId) : undefined;
  const [browsing, setBrowsing] = useState(listed === 'open'), [naming, setNaming] = useState<Naming | null>(null), [moving, setMoving] = useState<{ x: number; y: number }>(), [options, setOptions] = useState<{ x: number; y: number }>();
  const listTrigger = useRef<HTMLButtonElement>(null), addFolder = useRef<HTMLButtonElement>(null), moveTrigger = useRef<HTMLButtonElement>(null);
  const { isOpen, setOpen } = useClosedFolders(board.id, board.folders.map(f => f.id));
  const folderId = objectId === null ? undefined : discussions.findLast(d => d.folderId !== undefined)?.folderId;
  // A conversation that becomes the current one is never left inside a folder this browser keeps closed.
  useEffect(() => { if (folderId !== undefined) setOpen(folderId, true); }, [objectId]);
  const movable = objectId !== null && discussions.length > 0 && !removal && !archived;
  const toggle = compact ? 'Expand discussions' : 'Collapse discussions';
  function browse(show: boolean) {
    setBrowsing(show);
    if (!show) listTrigger.current?.focus();
  }
  /** Out of the list: back to the conversation it was opened over, or off the page when the page is the list. */
  function leaveList() {
    if (listed === 'open') onClose(); else browse(false);
  }
  /** Brings the folder list into view, which the narrow layout and a collapsed panel keep out of sight. */
  function showList() {
    if (compact) onCompact(false);
    if (phone || matchMedia('(max-width: 840px)').matches) setBrowsing(true);
  }
  /** Closes the Move to folder menu, handing focus back to its button unless something else takes it. */
  function closeMove(refocus = true) {
    setMoving(undefined);
    if (refocus) requestAnimationFrame(() => moveTrigger.current?.focus());
  }
  /** Puts focus on a folder's own button once it is back on screen, after naming it. */
  function focusFolder(id: string) {
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-folder="${CSS.escape(id)}"] .folder-main`)?.focus());
  }
  function chooseName(choice: Naming, name: string | null) {
    setNaming(null);
    if (choice.folderId !== null) {
      if (name) onRenameFolder(choice.folderId, name);
      focusFolder(choice.folderId);
      return;
    }
    if (name === null) { addFolder.current?.focus(); return; }
    const id = onCreateFolder(name || DEFAULT_FOLDER_NAME);
    if (choice.moveObjectId !== undefined) onMove(choice.moveObjectId, id);
    focusFolder(id);
  }
  function setReplyId(id?: string) {
    remember({ text: draft?.text ?? '', replyId: id });
  }
  function selectReply(id?: string) {
    setReplyId(id);
    field.current?.focus();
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
  const quote = (message: Message) => <ReplyQuote message={message} who={who} actor={board.participants[message.authorId === PENDING_AUTHOR ? me : message.authorId]} onJump={jumpTo}/>;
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
  function renderBranch({ replies, count }: ThreadMessage): ReactNode {
    if (!replies.length) return null;
    return <details className="discussion-branch" open>
      <summary onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); }}>{count} {count === 1 ? 'reply' : 'replies'}</summary>
      <ol>{replies.map(renderMessage)}</ol>
    </details>;
  }
  /** The agent working on or answering a message, and any agent the answer handed the work to. */
  function renderTask(thread: ThreadMessage): ReactNode {
    const { message } = thread, task = thread.agent?.progress, answer = thread.agent?.answer, result = answer?.message, agent = thread.agent?.name;
    if (!agent) return null;
    return <div className="discussion-task">
      <section className="discussion-message" aria-label={agent} data-message-id={result?.id} tabIndex={result ? -1 : undefined}>
        <header><ParticipantIcon actor={Object.values(board.participants).find(p => p.kind === 'agent' && p.name === agent)}/><strong>{agent}</strong>{task && <span className="discussion-status" data-status={task.status} role="status">{task.status === 'active' ? task.activity ?? 'Working…' : taskStatus[task.status]}</span>}{result && controls(result)}</header>
        {(result || task?.error) && <p><ObjectLinks text={agentResultText(result?.text ?? task?.error?.message ?? '')} board={board} onPreview={onPreviewObject} onReveal={onFollowObject}/></p>}
        {answer?.stopped && <p className="discussion-notice" role="note">{handoffStopped}</p>}
        {result && reactions(result)}
        {result?.suggestions && agentsOn.has(result.authorId) && !hasReply(board, result.id) && <QuickReplies options={result.suggestions} disabled={!joined}
          onPick={option => { revealSent.current = true; onSend(`${option} @${agent}`, result.id); field.current?.focus(); }}/>}
      </section>
      {answer && renderTask(answer)}
      {answer && renderBranch(answer)}
      <ConflictReview board={board} taskId={message.id} agentName={agent} onResolve={onResolve} onReveal={onReveal}/>
    </div>;
  }
  function renderMessage(thread: ThreadMessage): ReactNode {
    const { message, quotes: answered } = thread;
    return <li key={message.id}><article className="discussion-message" data-message-id={message.id} aria-label={`${who(message.authorId)}, ${when(message.createdAt)}`}
      tabIndex={-1}>
      <header><ParticipantIcon actor={board.participants[message.authorId === PENDING_AUTHOR ? me : message.authorId]}/><strong>{who(message.authorId)}</strong>
        <time dateTime={message.createdAt}>{when(message.createdAt)}</time>{controls(message)}</header>
      {answered && quote(answered)}
      <p><MessageText parts={messageParts(message, board)}/></p>
      {message.area && <button type="button" className="area-chip message-area" aria-label={`Circled area: ${areaLabel(board, message.area)}`} onClick={() => circle.onShow(message.area!)}>
        {areaIcon}<span>{areaLabel(board, message.area)}</span></button>}
      {reactions(message)}
      {renderTask(thread)}
    </article>{renderBranch(thread)}</li>;
  }
  return <aside className={`discussion-panel${compact ? ' compact' : ''}${browsing ? ' browsing' : ''}${circle.circling || circle.showing ? ' yield' : ''}`} aria-label="Discussion" style={style} onKeyDown={e => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (browsing) leaveList();
    else if (circle.label !== undefined && e.target === field.current) circle.onRemove();
    else if (replyTarget) selectReply();
    else onClose();
  }}>
    {edge}
    <DiscussionList board={board} cleared={cleared} name={name} current={objectId} joined={joined} onBack={leaveList} phone={phone}
      onOpen={id => { browse(false); if (id !== objectId || listed === 'open') onOpen(id); }} naming={naming} onNaming={setNaming} onName={chooseName} addButton={addFolder}
      onDeleteFolder={onDeleteFolder} isOpen={isOpen} setOpen={setOpen}
      onMove={(id, folder) => { onMove(id, folder); if (folder !== null) setOpen(folder, true); }}/>
    <div className="discussion-chat">
    {phone ? <header className="discussion-header">
      <button className="icon-button" ref={listTrigger} aria-label="Back" onClick={listed ? onList : onClose}><Icon name="back"/></button>
      {object && <span className="discussion-swatch" style={{ backgroundColor: boardPaint(object.style.fill, 'fill') }}/>}
      <h2>{object ? objectName(board, object, 160) : title}</h2>
      {objectId !== null && (discussions.length > 0 || !removal) && <button className="icon-button" ref={moveTrigger} aria-label="Discussion options" aria-haspopup="menu" aria-expanded={!!options}
        onClick={e => { const box = e.currentTarget.getBoundingClientRect(); setOptions({ x: box.right - 208, y: box.bottom + 4 }); }}><Icon name="more"/></button>}
    </header> : <header className="discussion-header">
      <button className="icon-button discussion-toggle" aria-label={toggle} aria-expanded={!compact} title={toggle} onClick={() => onCompact(!compact)}>
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
          <path d="M3 4h18v16H3zM9 4v16"/><path d={compact ? 'm14 9 3 3-3 3' : 'm17 9-3 3 3 3'}/>
        </svg>
      </button>
      <button className="icon-button discussion-browse" ref={listTrigger} aria-label="Object discussions" onClick={() => browse(true)}>{listIcon}</button>
      <h2>{objectId === null || removal ? title : <button className="object-name" aria-label={`Rename ${title}`} onClick={onRename}>{title}</button>}</h2>
      {movable && <button className="icon-button" ref={moveTrigger} aria-label="Move to folder" title="Move to folder" aria-haspopup="menu" aria-expanded={!!moving} disabled={!joined}
        onClick={e => { const box = e.currentTarget.getBoundingClientRect(); setMoving(moving ? undefined : { x: box.right - 208, y: box.bottom + 4 }); }}><Icon name="folder-move"/></button>}
      {objectId !== null && discussions.length > 0 && <>
        {!removal && (archived
          ? <button className="icon-button" aria-label="Restore discussion" title="Restore discussion" onClick={() => onArchive(false)}>{restoreIcon}</button>
          : <button className="icon-button" aria-label="Archive discussion" title="Archive discussion" onClick={() => onArchive(true)}>{archiveIcon}</button>)}
        {/* A running request answers into this discussion, so it stays until the request ends. */}
        <button className="icon-button" aria-label="Delete discussion" title="Delete discussion" disabled={running} onClick={() => setDeleting(true)}>{deleteIcon}</button>
      </>}
      <button className="icon-button" aria-label="Close discussion" onClick={onClose}>{closeIcon}</button>
    </header>}
    {options && <ContextMenu at={options} label="Discussion options" onClose={() => setOptions(undefined)}>
      {!removal && <MenuItem onSelect={() => { setOptions(undefined); onRename(); }}>Rename</MenuItem>}
      {movable && joined && <MenuItem onSelect={() => { setOptions(undefined); setMoving(options); }}>Move to folder</MenuItem>}
      {discussions.length > 0 && !removal && <MenuItem onSelect={() => { setOptions(undefined); onArchive(!archived); }}>{archived ? 'Restore' : 'Archive'}</MenuItem>}
      {/* A running request answers into this discussion, so it stays until the request ends. */}
      {discussions.length > 0 && <MenuItem danger disabled={running} onSelect={() => { setOptions(undefined); setDeleting(true); }}>Delete</MenuItem>}
    </ContextMenu>}
    {!removal && archived && <p className="discussion-archived">Archived by <ParticipantIcon actor={board.participants[archived.by]}/>{who(archived.by)} · <time dateTime={archived.at}>{when(archived.at)}</time></p>}
    {removal && <p className="discussion-removed">{removal.by ? <>Removed by <ParticipantIcon actor={board.participants[removal.by]}/>{who(removal.by)} · <time dateTime={removal.at}>{when(removal.at)}</time></> : 'Removed'}</p>}
    <ol ref={list} className="discussion-messages">
      {objectId !== null && <ConflictReview board={board} objectId={objectId} onResolve={onResolve} onReveal={onReveal}/>}
      {roots.map(renderMessage)}
    </ol>
    <Composer value={draft?.text ?? ''} setValue={text => remember({ text, replyId })} participants={board.participants} agents={agentsOn} field={field} autoFocus={!requestId && (phone ? !browsing && !messages.length : objectId === null || !messages.length)}
      reply={replyTarget && <>{quote(replyTarget)}<button type="button" className="icon-button" aria-label="Cancel reply" onClick={() => selectReply()}>{closeIcon}</button></>}
      onSend={text => { revealSent.current = true; onSend(text, replyTarget?.id, true); remember(); }}
      onClear={() => { if (clearable.length) setClearing(clearable); }} circle={circle}/>
    {moving && objectId !== null && <ContextMenu at={moving} label="Move to folder" onClose={closeMove}>
      {board.folders.map(folder => <MenuChoice key={folder.id} checked={folder.id === folderId} onSelect={() => { closeMove(); onMove(objectId, folder.id); setOpen(folder.id, true); }}><Icon name="folder"/><span>{folder.name}</span></MenuChoice>)}
      {folderId !== undefined && <MenuItem onSelect={() => { closeMove(); onMove(objectId, null); }}><Icon name="undo"/>Take out of folder</MenuItem>}
      {board.folders.length > 0 && <Separator/>}
      <MenuItem onSelect={() => { closeMove(false); showList(); setNaming({ folderId: null, moveObjectId: objectId }); }}><Icon name="folder-plus"/>New folder</MenuItem>
    </ContextMenu>}
    {deleting && <Confirm question={`Delete ${title} discussion for everyone?`} action="Delete" onConfirm={async () => onDelete()} onClose={() => setDeleting(false)}/>}
    {clearing && <Confirm question={`Clear ${title} for you?`} action="Clear" onConfirm={async () => { await onClear(clearing); remember(); }}
      onClose={() => {
        setClearing(undefined);
        // Edge leaves the box the dialog hands focus back to deaf to typing until it is focused afresh.
        field.current?.blur(); field.current?.focus();
      }}/>}
    </div>
  </aside>;
}

/** Under an agent's answer that named another agent too late in a chain to start it. */
const handoffStopped = 'No task started. Agents can pass work on at most twice in a row.';

/** The replies an agent offered with its answer, until someone replies in that thread. */
function QuickReplies({ options, disabled, onPick }: { options: string[]; disabled: boolean; onPick: (option: string) => void }) {
  return <div className="quick-replies" role="group" aria-label="Quick replies">
    {options.map(option => <button key={option} type="button" disabled={disabled} onClick={() => onPick(option)}>{option}</button>)}
  </div>;
}

function Confirm({ question, action, onConfirm, onClose }: { question: string; action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), [state, setState] = useState<'saving' | 'failed'>();
  useEffect(() => { dialog.current?.showModal(); }, []);
  // Close the modal before it unmounts, so focus can return to the message box.
  const close = () => { dialog.current?.close(); onClose(); };
  function confirm() {
    // Disabling the focused button would drop focus to the page, where keys like Delete act on the board.
    dialog.current?.focus();
    setState('saving');
    onConfirm().then(close, () => setState('failed'));
  }
  // The board behind takes no keys, copies or pastes while the dialog is open.
  return <dialog ref={dialog} tabIndex={-1} aria-label={question} onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } }}
    onPaste={e => e.stopPropagation()} onCopy={e => e.stopPropagation()}>
    <div className="clear-discussion">
      <p>{question}</p>
      {state === 'failed' && <p role="alert">That did not work. Try again.</p>}
      <button type="button" autoFocus onClick={close}>Cancel</button>
      <button type="button" className="primary" disabled={state === 'saving'} onClick={confirm}>{action}</button>
    </div>
  </dialog>;
}

function ReplyQuote({ message, who, actor, onJump }: { message: Message; who: (id: string) => string; actor: Actor | undefined; onJump: (id: string) => void }) {
  return <button type="button" className="message-quote" onClick={() => onJump(message.id)}>
    <strong><ParticipantIcon actor={actor}/>{who(message.authorId)}</strong>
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
  const query = match?.[1];
  return query !== undefined ? { start: caret - query.length - 1, query } : undefined;
}

/** `value` as it was when `key` last changed. */
function useHeld<T>(value: T, key: number | undefined): T {
  const [held, setHeld] = useState({ key, value });
  if (held.key === key) return held.value;
  setHeld({ key, value });
  return value;
}

function Composer({ value, setValue, participants, agents, onSend, onClear, autoFocus, field, reply, circle }: {
  value: string; setValue: (text: string) => void;
  participants: Record<string, Actor>; agents: ReadonlySet<string>; onSend: (text: string) => void; onClear: () => void; autoFocus: boolean;
  field: RefObject<HTMLTextAreaElement | null>; reply?: ReactNode; circle: ComposerCircle;
}) {
  const [caret, setCaret] = useState(value.length), [active, setActive] = useState(0);
  const typed = mentionQuery(value, caret);
  // Escape closes the mention list first; it stays closed until the query is typed anew.
  const [dismissed, setDismissed] = useState<number>();
  const past = usePastIds(), online = useOnlineIds();
  // The list keeps the order it opened with: someone coming or going would otherwise move another name under Enter.
  const ordering = useHeld(online, typed?.start);
  const options = typed && typed.start !== dismissed ? mentionSuggestions(participants, typed.query, past, ordering, agents) : [];
  const unanswered = unansweredText(value, participants, agents, options.length ? { start: typed!.start, end: caret } : undefined);
  const listbox = useRef(`mentions-${crypto.randomUUID()}`).current;
  // After the menu that opened the panel hands focus back, a new discussion starts in the message box.
  useEffect(() => { if (autoFocus) requestAnimationFrame(() => field.current?.focus()); }, [autoFocus, field]);
  // An area just circled, on the canvas, hands the person back to their message. Its label may change later, with the object's text.
  useEffect(() => { if (circle.area) field.current?.focus(); }, [circle.area, field]);
  const areaId = useRef(`area-${crypto.randomUUID()}`).current;
  // Place the caret with the inserted value, before another keystroke can arrive.
  const pickedCaret = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (pickedCaret.current === undefined) return;
    field.current?.focus();
    field.current?.setSelectionRange(pickedCaret.current, pickedCaret.current);
    pickedCaret.current = undefined;
  }, [value, field]);
  function mention() {
    const input = field.current;
    if (!input) return;
    const prefix = value.slice(0, input.selectionStart);
    const inserted = /\S$/.test(prefix) ? ' @' : '@';
    const at = prefix.length + inserted.length;
    const next = prefix + inserted + value.slice(input.selectionEnd);
    if (next.length > input.maxLength) return;
    pickedCaret.current = at;
    setValue(next); setCaret(at); setActive(0);
  }
  function pick(actor: Actor) {
    if (!typed) return;
    const inserted = `@${actor.name} `, next = value.slice(0, typed.start) + inserted + value.slice(caret), at = typed.start + inserted.length;
    pickedCaret.current = at;
    setValue(next); setCaret(at); setActive(0);
  }
  function send() {
    if (!value.trim()) return;
    if (value.trim().toLowerCase() === '/clear') { setValue(''); onClear(); } else onSend(value);
    setCaret(0);
  }
  function keys(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (options.length && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(typed?.start); return; }
    if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setActive(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return; }
    if (options.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); const actor = options.at(Math.min(active, options.length - 1)); if (actor) pick(actor); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  }
  return <form className="discussion-composer" onSubmit={e => { e.preventDefault(); send(); }}>
    {reply && <div className="composer-reply">{reply}</div>}
    {circle.label !== undefined && <div className="composer-area"><span className="area-chip">{areaIcon}<span id={areaId}>{circle.label}</span>
      <button type="button" aria-label="Remove circled area" title="Remove circled area" onClick={() => { circle.onRemove(); field.current?.focus(); }}>{removeAreaIcon}</button></span></div>}
    {options.length > 0 && <ul id={listbox} role="listbox" aria-label="Mention" className="mention-options">
      {options.map((actor, i) => {
        const { state, label } = mentionPresence(actor, online);
        return <li key={actor.id} id={`${listbox}-${i}`} role="option" aria-label={label} aria-selected={i === active} data-presence={state} onPointerDown={e => { e.preventDefault(); pick(actor); }}><span className="mention-icon"><ParticipantIcon actor={actor}/></span>{actor.name}</li>;
      })}
    </ul>}
    <textarea ref={field} aria-label="Message" placeholder="Write a message…" rows={1} maxLength={10_000} value={value}
      role="combobox" aria-expanded={options.length > 0} aria-controls={listbox} aria-autocomplete="list" aria-activedescendant={options.length ? `${listbox}-${Math.min(active, options.length - 1)}` : undefined}
      aria-describedby={circle.label === undefined ? undefined : areaId}
      onChange={e => {
        const { value: next, selectionStart } = e.target;
        setValue(next); setCaret(selectionStart); setActive(0);
        if (!mentionQuery(next, selectionStart)) setDismissed(undefined);
      }} onSelect={e => setCaret(e.currentTarget.selectionStart)} onKeyDown={keys}/>
    {/* Always there, so a screen reader hears the words arrive. */}
    <p className="discussion-notice composer-notice" aria-live="polite">{unanswered}</p>
    <div className="composer-tools">
      <button type="button" className="icon-button circle-button" aria-label="Circle part of the board" title="Circle part of the board" aria-pressed={circle.circling} onClick={circle.onToggle}>{circleIcon}</button>
      <button type="button" className="icon-button mention-button" aria-label="Mention" title="Mention" onClick={mention}>@</button>
    </div>
    <button type="submit" className="primary" disabled={!value.trim()}>Send
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
    </button>
  </form>;
}
