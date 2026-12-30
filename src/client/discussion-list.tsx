import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_FOLDER_NAME, MAX_FOLDER_NAME_LENGTH, type Board, type Folder } from '../domain/board';
import { discussionIndex, discussionsOf, hiddenMessages, messageCount, originOf, type OriginName } from './discussion';
import { ContextMenu, MenuItem } from './menu';
import { Icon } from './icon';
import { boardPaint } from './theme';

/** A folder being named: a new one, which may take a conversation in once it exists, or one that is being renamed. */
export type Naming = { folderId: null; moveObjectId?: string | undefined } | { folderId: string };

type ListProps = {
  board: Board; cleared: ReadonlySet<string>; name: OriginName; current: string | null; joined: boolean;
  onOpen: (objectId: string | null) => void; onBack: () => void;
  naming: Naming | null; onNaming: (naming: Naming | null) => void; onName: (naming: Naming, name: string | null) => void;
  onDeleteFolder: (folderId: string) => void; onMove: (objectId: string, folderId: string | null) => void;
  isOpen: (folderId: string) => boolean; setOpen: (folderId: string, open: boolean) => void;
  addButton: RefObject<HTMLButtonElement | null>; phone: boolean;
};
type Dragging = { objectId: string; title: string; swatch: string | undefined; x: number; y: number };
/** Pointer distance before a press on a conversation becomes a drag, so a click still opens it. */
const DRAG_DISTANCE = 6;

/** The name of a folder as it is typed: Enter or leaving the field keeps it, Escape drops it. Line breaks and tabs become spaces. */
function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null), done = useRef(false);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  function end(save: boolean) {
    if (done.current) return;
    done.current = true;
    onDone(save ? (input.current?.value ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim() : null);
  }
  return <input ref={input} aria-label="Folder name" maxLength={MAX_FOLDER_NAME_LENGTH} defaultValue={initial}
    onKeyDown={e => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); end(true); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
    }} onBlur={() => end(true)}/>;
}

/** Every discussion on the board: the board's own, folders with their conversations, the loose ones, and the settled ones last. */
export function DiscussionList(props: ListProps) {
  const { board, cleared, name, current, joined, onOpen, onBack, naming, onNaming, onName, onDeleteFolder, onMove, isOpen, setOpen, addButton, phone } = props;
  const hidden = hiddenMessages(board, cleared), { folders, loose, archived } = discussionIndex(board);
  const list = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ folder: Folder; at: { x: number; y: number } }>();
  const [drag, setDrag] = useState<Dragging>(), [over, setOver] = useState<string | null>(null);
  const press = useRef<{ objectId: string; pointerId: number; x: number; y: number; started: boolean } | null>(null);
  const pointersThatDragged = useRef(new Set<number>()), releasedDragPointer = useRef<number | null>(null);
  const latest = useRef({ ...props, hidden });
  latest.current = { ...props, hidden };

  useEffect(() => {
    /** The folder under the pointer, `'list'` for the list outside any folder, or null away from the list. */
    function targetAt(x: number, y: number): string | null {
      const element = document.elementFromPoint(x, y);
      if (!element || !list.current?.contains(element)) return null;
      if (element.closest('.discussion-board, .discussion-archive')) return null;
      return element.closest<HTMLElement>('[data-folder]')?.dataset['folder'] ?? 'list';
    }
    function cancel() { press.current = null; setDrag(undefined); setOver(null); }
    function cancelPointer(e: PointerEvent) {
      pointersThatDragged.current.delete(e.pointerId);
      if (press.current?.pointerId === e.pointerId) cancel();
    }
    function move(e: PointerEvent) {
      if (e.buttons === 0) { cancelPointer(e); return; }
      const gesture = press.current;
      if (gesture?.pointerId !== e.pointerId) return;
      if (!gesture.started) {
        if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) < DRAG_DISTANCE) return;
        gesture.started = true;
        // A release can produce a click even long after Escape or blur cancelled the drag.
        pointersThatDragged.current.add(gesture.pointerId);
      }
      const { board, name } = latest.current, object = board.objects.find(o => o.id === gesture.objectId);
      const { title } = originOf(board, gesture.objectId, discussionsOf(board, gesture.objectId), name);
      setDrag({ objectId: gesture.objectId, title, swatch: object && boardPaint(object.style.fill, 'fill'), x: e.clientX, y: e.clientY });
      setOver(targetAt(e.clientX, e.clientY));
    }
    function release(e: PointerEvent) {
      if (pointersThatDragged.current.delete(e.pointerId)) releasedDragPointer.current = e.pointerId;
      const gesture = press.current;
      if (gesture?.pointerId !== e.pointerId) return;
      if (!gesture.started) { press.current = null; return; }
      const target = targetAt(e.clientX, e.clientY);
      cancel();
      if (target === null) return;
      latest.current.onMove(gesture.objectId, target === 'list' ? null : target);
    }
    function escape(e: KeyboardEvent) { if (e.key === 'Escape' && press.current?.started) { e.stopPropagation(); cancel(); } }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancelPointer);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancelPointer); window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);

  /** Closes a folder's menu and hands focus to that folder's button, or to `elsewhere` when the folder is about to go. */
  function closeMenu(refocus?: string | RefObject<HTMLButtonElement | null>) {
    setMenu(undefined);
    if (refocus === undefined) return;
    requestAnimationFrame(() => (typeof refocus === 'string' ? list.current?.querySelector<HTMLElement>(`[data-folder="${CSS.escape(refocus)}"] .folder-options`) : refocus.current)?.focus());
  }
  const row = (objectId: string) => {
    const discussions = discussionsOf(board, objectId), { removal, title } = originOf(board, objectId, discussions, name);
    const object = board.objects.find(o => o.id === objectId), settled = removal !== undefined || discussions.every(d => d.archived);
    return <li key={objectId} data-conversation={objectId} className={drag?.objectId === objectId ? 'lifted' : undefined}
      onPointerDown={e => {
        if (e.button !== 0) return;
        pointersThatDragged.current.delete(e.pointerId);
        // A click follows its own pointerup at once, so a release remembered at a new press never got one.
        releasedDragPointer.current = null;
        if (!joined || settled || e.pointerType === 'touch' || (press.current && press.current.pointerId !== e.pointerId)) return;
        press.current = { objectId, pointerId: e.pointerId, x: e.clientX, y: e.clientY, started: false };
      }}>
      <button aria-current={current === objectId ? 'page' : undefined} onClick={e => {
        const pointer = e.nativeEvent, dragged = releasedDragPointer.current;
        // Letting go of one button while another is held clicks without a pointerup, so the drag is still unreleased.
        const unreleased = pointer instanceof PointerEvent && pointersThatDragged.current.delete(pointer.pointerId);
        if (e.detail > 0 && (unreleased || (dragged !== null && (!(pointer instanceof PointerEvent) || pointer.pointerId === dragged)))) {
          releasedDragPointer.current = null;
          return;
        }
        onOpen(objectId);
      }}>
        <span className="discussion-swatch" style={{ backgroundColor: object && boardPaint(object.style.fill, 'fill') }}/>
        <span className="discussion-origin"><strong>{title}</strong></span>
        <span className="discussion-count">{removal ? 'Removed · ' : ''}{messageCount(board, objectId, hidden)}</span>
      </button>
    </li>;
  };
  const nameRow = (initial: string) => <div className="discussion-folder-row editing">
    <span className="folder-main"><span className="folder-caret"><Icon name="caret"/></span><Icon name="folder"/>
      <NameInput initial={initial} onDone={value => { if (naming) onName(naming, value); }}/></span>
  </div>;
  const folder = ({ folder, conversations }: typeof folders[number]) => {
    const open = isOpen(folder.id), editing = naming?.folderId === folder.id;
    return <li key={folder.id} data-folder={folder.id} className="discussion-folder">
      <div className="discussion-folder-row" data-open={open} data-drop={over === folder.id ? 'true' : undefined}>
        {editing ? nameRow(folder.name) : <>
          <button className="folder-main" aria-expanded={open} onClick={() => setOpen(folder.id, !open)}>
            <span className="folder-caret"><Icon name="caret"/></span><Icon name="folder"/>
            <strong>{folder.name}</strong><span className="discussion-count">{conversations.length}</span>
          </button>
          <button className="icon-button folder-options" aria-label={`${folder.name} options`} aria-haspopup="menu" aria-expanded={menu?.folder.id === folder.id} disabled={!joined}
            onClick={e => { const box = e.currentTarget.getBoundingClientRect(); setMenu(menu?.folder.id === folder.id ? undefined : { folder, at: { x: box.left, y: box.bottom + 4 } }); }}><Icon name="more"/></button>
        </>}
      </div>
      {open && conversations.length > 0 && <ul className="discussion-index folder-contents" aria-label={folder.name}>{conversations.map(row)}</ul>}
    </li>;
  };
  const newFolder = naming?.folderId === null;
  return <nav className="discussion-sidebar" aria-label="Discussions">
    <header>{phone && <button className="icon-button" aria-label="Back" onClick={onBack}><Icon name="back"/></button>}<h2>Discussions</h2>
      <button className="icon-button discussion-new-folder" ref={addButton} aria-label="New folder" title="New folder" disabled={!joined || newFolder}
        onClick={() => onNaming({ folderId: null })}><Icon name="folder-plus"/></button>
      {!phone && <button className="icon-button discussion-browse" aria-label="Back to discussion" onClick={onBack}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>}
    </header>
    <div className="discussion-lists" ref={list} data-dragging={drag ? 'true' : undefined}>
      <button className="discussion-board" aria-label="Board discussion" aria-current={current === null ? 'page' : undefined} onClick={() => onOpen(null)}>
        <Icon name="discussion"/>Board<span className="discussion-count">{messageCount(board, null, hidden)}</span>
      </button>
      {(folders.length > 0 || newFolder) && <ul className="discussion-index discussion-folders">
        {folders.map(folder)}
        {newFolder && <li className="discussion-folder">{nameRow(DEFAULT_FOLDER_NAME)}</li>}
      </ul>}
      <ul className="discussion-index discussion-loose">{loose.map(row)}</ul>
      {archived.length > 0 && <details className="discussion-archive" aria-label="Archived" open={current !== null && archived.includes(current)}>
        <summary>Archived<span className="discussion-count">{archived.length}</span></summary>
        <ul className="discussion-index">{archived.map(row)}</ul>
      </details>}
    </div>
    {menu && <ContextMenu at={menu.at} label={`${menu.folder.name} options`} onClose={() => closeMenu(menu.folder.id)}>
      <MenuItem onSelect={() => { closeMenu(); onNaming({ folderId: menu.folder.id }); }}>Rename</MenuItem>
      <MenuItem onSelect={() => { closeMenu(addButton); onDeleteFolder(menu.folder.id); }}>Delete folder</MenuItem>
    </ContextMenu>}
    {drag && createPortal(<div className="discussion-ghost" style={{ left: drag.x + 10, top: drag.y + 6 }} aria-hidden="true">
      <span className="discussion-swatch" style={{ backgroundColor: drag.swatch }}/><span>{drag.title}</span>
    </div>, document.body)}
  </nav>;
}
