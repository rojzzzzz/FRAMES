import { ImageBody } from './image-crop';
import { objectName, versionOf } from '../domain/board';
import { createContext, useContext, useEffect, useCallback, useRef, useState, useSyncExternalStore, type ChangeEvent, type Dispatch, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, ControlButton, Controls, ConnectionMode, Handle as FlowHandle, MarkerType, Position, useReactFlow, useViewport, type Edge, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import { ASSET_TYPES, clone, CONTAINER_TYPES, HTML_TYPE, isFillTransparency, isDocumentType, isImageType, isTextSize, MARKDOWN_TYPE, OBJECT_SIZE_LIMITS, parseBoard, shapeKind, subtree, type Board, type BoardObject, type Geometry, type Handle, type NewAsset, type ShapeKind, type StrokePoint } from '../domain/board';
import { Editor, newObject } from './editor';
import { OBJECT_DEFAULTS } from '../domain/object-defaults';
import { bounds, normalizeRotation, resizeGeometry } from './geometry';
import { CLIP_TYPE, copyObjects, readClip, writeClip, type Clip } from './clipboard';
import { Choices, ContextMenu, MenuItem, Separator, Slider, Swatches } from './menu';
import { editTable, readTable, writeTable, type TableEdit } from './table';
import { SHAPE_PICKER, shapeOutline, shapeSize } from './shapes';
import { DEFAULT_STROKE, PenDrawing, PenFormatting, StrokeBody, strokeAppearance, type StrokeAppearance } from './pen';
import { TextBoxFormatting, TextFormatting, hasEditableText, textProperties } from './text-formatting';
import { TextBoxDrawing } from './text-box-drawing';
import { boardPaint } from './theme';
import { DiscussionList, DiscussionPanel } from './discussion-panel';
import { generatedObjectSources, hiddenMessages, messageCount } from './discussion';
import { useCleared } from './cleared';
import { pendingReviews } from './agent-conflicts';
import { NameField } from './name-field';
import { DocumentBody, HtmlDocumentBody, markdownSource, matchImages, rememberSource } from './document';
import '@xyflow/react/dist/style.css';
import './style.css';

type ObjectNode = Node<{ object: BoardObject; editing: boolean; messages: number; me: string; mediaType?: string; source?: { objectId: string | null; requestId: string }; review?: { objectId: string | null; requestId: string } }, 'boardObject'>;
const Editing = createContext<Editor>(null!), Typing = createContext<Dispatch<SetStateAction<string | null>>>(() => {}), Discussing = createContext<(objectId: string | null, requestId?: string) => void>(() => {});
const names: Record<string, string> = { note: 'Note', text: 'Text', shape: 'Shape', image: 'Image', document: 'Document', group: 'Group', section: 'Section', stroke: 'Pen stroke', sticker: 'Sticker' };
const handles: [Handle, Position][] = [['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left]];
// Pictures chosen in this browser show at once; other viewers load the saved file from the host.
const previews = new Map<string, string>();
/** Where this browser reads an asset: its local copy while the host may not hold it yet, else the board's address. */
const assetUrl = (assetId: string) => previews.get(assetId) ?? `/api/assets/${assetId}`;
type IconName = 'discussion' | 'select' | 'hand' | 'pen' | 'stickers' | 'note' | 'text' | 'shape' | 'image' | 'file' | 'section' | 'group' | 'ungroup' | 'fit' | 'close' | 'delete' | 'forward' | 'backward' | 'rotate' | 'undo' | 'redo';
function Icon({ name }: { name: IconName }) {
  const paths = {
    discussion: <path d="M4 5h16v11H9l-5 4z"/>,
    select: <path d="m5 3 14 10-7 1-3 7z"/>,
    hand: <path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.6l-3.6-5a1.6 1.6 0 0 1 2.5-2z"/>,
    pen: <path d="m4 20 1-5L16 4a2.8 2.8 0 0 1 4 4L9 19zM14 6l4 4M5 15l4 4"/>,
    stickers: <><path d="M13 21H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v5z"/><path d="M13 21v-5a3 3 0 0 1 3-3h5M8 8h.01M16 8h.01M8 13c1 1.3 2.5 1.6 4 .8"/></>,
    note: <><path d="M5 3h10l4 4v14H5z"/><path d="M15 3v5h4M8 12h8M8 16h5"/></>,
    text: <><path d="M4 4h16M12 4v16M8 20h8M4 4v4M20 4v4"/></>,
    shape: <rect x="4" y="4" width="16" height="16" rx="3"/>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6M15.5 8.5h.01"/></>,
    file: <><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></>,
    section: <path d="M9 3 7 21M17 3l-2 18M4 9h16M3 15h16"/>,
    group: <><rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 3"/><rect x="7" y="7" width="5" height="5"/><rect x="12" y="12" width="5" height="5"/></>,
    ungroup: <><rect x="3" y="3" width="8" height="8"/><rect x="13" y="13" width="8" height="8"/></>,
    fit: <><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    delete: <><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></>,
    forward: <><path d="m12 3 6 4-6 4-6-4zM4 12l8 5 8-5M4 17l8 5 8-5"/></>,
    backward: <><path d="m12 13 6 4-6 4-6-4zM4 7l8 5 8-5M4 2l8 5 8-5"/></>,
    undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>,
    redo: <path d="m15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12h3"/>,
    rotate: <><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></>
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
function Resize({ object, sx, sy }: { object: BoardObject; sx: -1 | 1; sy: -1 | 1 }) {
  const editor = useContext(Editing), { zoom } = useViewport();
  const gesture = useRef<{ x: number; y: number; start: Geometry; zoom: number } | null>(null);
  function down(e: ReactPointerEvent<HTMLButtonElement>) {
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { x: e.clientX, y: e.clientY, start: clone(object.geometry), zoom }; editor.beginGesture();
  }
  function end(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!gesture.current) return;
    gesture.current = null; editor.endGesture();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  return <button className={`resize nodrag nopan ${sx > 0 ? 'east' : 'west'} ${sy > 0 ? 'south' : 'north'}`} aria-label={`Resize ${sx > 0 ? 'right' : 'left'} ${sy > 0 ? 'bottom' : 'top'}`}
    onPointerDown={down} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onPointerMove={e => { const g = gesture.current; if (g) editor.update(object.id, 'geometry', resizeGeometry(g.start, (e.clientX - g.x) / g.zoom, (e.clientY - g.y) / g.zoom, sx, sy)); }}/>;
}
function Rotate({ object }: { object: BoardObject }) {
  const editor = useContext(Editing), flow = useReactFlow();
  const gesture = useRef<{ geometry: Geometry; center: { x: number; y: number }; angle: number } | null>(null);
  const angle = (x: number, y: number, c: { x: number; y: number }) => Math.atan2(y - c.y, x - c.x) * 180 / Math.PI;
  function end(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!gesture.current) return;
    gesture.current = null; editor.endGesture(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  return <button className="rotate nodrag nopan" aria-label="Rotate object" onPointerDown={e => {
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId);
    const g = editor.absolute(object.id), center = flow.flowToScreenPosition({ x: g.x + g.width / 2, y: g.y + g.height / 2 });
    gesture.current = { geometry: clone(object.geometry), center, angle: angle(e.clientX, e.clientY, center) }; editor.beginGesture();
  }} onPointerMove={e => {
    const g = gesture.current; if (!g) return;
    let degrees = normalizeRotation(g.geometry.rotation + angle(e.clientX, e.clientY, g.center) - g.angle);
    if (e.shiftKey) degrees = normalizeRotation(Math.round(degrees / 15) * 15);
    editor.update(object.id, 'geometry', { rotation: degrees });
  }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><Icon name="rotate"/></button>;
}
const isContainer = (o: BoardObject) => CONTAINER_TYPES.includes(o.type);
/** Notes, shapes and text type anywhere on their body; a section types only in its title. */
const objectMediaType = (board: Board, object: BoardObject) => board.assets[String(object.content.assetId)]?.mediaType;
const typeable = (o: BoardObject, target: EventTarget | null, mediaType?: string) => o.type === 'section' ? !!(target as HTMLElement | null)?.closest?.('.section-heading')
  : o.type === 'document' ? mediaType === MARKDOWN_TYPE && !(target as HTMLElement | null)?.closest?.('a, button, textarea') : hasEditableText(o);
function CanvasObject({ data, selected }: NodeProps<ObjectNode>) {
  const [cropping, setCropping] = useState(false);
  const closeCrop = useCallback(() => setCropping(false), []);
  const editor = useContext(Editing), startTyping = useContext(Typing), openDiscussion = useContext(Discussing), { object, editing, messages, source, review } = data, field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => { const f = field.current; if (editing && f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, [editing]);
  const name = names[object.type] ?? 'Object', kind = object.type === 'shape' ? shapeKind(object) : undefined, assetId = typeof object.content.assetId === 'string' ? object.content.assetId : '';
  // Until typing starts the text ignores the pointer, so pressing anywhere on the object moves it.
  const text = { ref: field, value: object.content.text, readOnly: !editing, tabIndex: editing ? 0 : -1, onBlur: () => startTyping(id => id === object.id ? null : id),
    onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); field.current?.blur(); } },
    onChange: (e: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => editor.update(object.id, 'text', e.target.value) };
  const editable = editing ? 'is-editing nodrag nopan nowheel' : '';
  let body;
  if (object.type === 'image') body = <ImageBody object={object} url={assetUrl(assetId)} editor={editor} active={cropping} close={closeCrop}/>;
  else if (object.type === 'document') body = data.mediaType === HTML_TYPE
    ? <HtmlDocumentBody key={`${object.incarnation}:${assetId}`} object={object} assetId={assetId}
        boardId={editor.getSnapshot().board.id} me={data.me} ready={editor.hasSavedDocumentAsset(object)}/>
    : <DocumentBody object={object} url={assetUrl} editing={editing} editor={editor} upload={upload} onClose={() => startTyping(id => id === object.id ? null : id)}/>;
  else if (object.type === 'stroke') body = <StrokeBody object={object}/>;
  else if (object.type === 'sticker') body = <span className="sticker-glyph" style={{ fontSize: Math.min(object.geometry.width, object.geometry.height) * 0.8 }}>{object.content.text}</span>;
  else if (object.type === 'section') body = <div className="section-heading"><input {...text} className={`section-title ${editable}`} aria-label="Section title"/></div>;
  else if (kind === 'table') body = <TableBody object={object} editing={editing}/>;
  else if (object.type !== 'group') body = <textarea {...text} className={`object-text ${editable}`} aria-label={`${name} text`}/>;
  const outlined = kind && kind !== 'table';
  const hasBackground = !outlined && object.type !== 'stroke';
  return <>
    <div className={`canvas-object ${object.type} ${selected ? 'is-selected' : ''}`} data-shape={kind} onDoubleClick={e => { if (object.type === 'image') { e.stopPropagation(); setCropping(true); } }} style={{ transform: `rotate(${object.geometry.rotation}deg)`, color: boardPaint(object.style.color, 'ink'), ...textProperties(object.style, object.type === 'text' ? object.geometry.height : undefined), ...hasBackground ? { background: fillPaint(object.style), borderColor: boardPaint(object.style.stroke, 'outline') } : {} }}>
      {outlined && <ShapeSvg kind={kind} {...object.geometry} className="shape-outline" fill={fillPaint(object.style)} stroke={boardPaint(object.style.stroke, 'outline')} strokeWidth={1.5}/>}
      {body}
      {(messages > 0 || review) && <button className="discussion-badge nodrag nopan"
        aria-label={`Discussion, ${messages} ${messages === 1 ? 'message' : 'messages'}${review ? ', agent changes to review' : ''}`}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); if (review) openDiscussion(review.objectId, review.requestId); else openDiscussion(object.id); }}>
        <Icon name="discussion"/>{messages > 0 && messages}{review && <i className="review-dot" aria-hidden="true"/>}</button>}
      {source && <button className="discussion-badge agent-request nodrag nopan" aria-label="Agent request"
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); openDiscussion(source.objectId, source.requestId); }}><Icon name="discussion"/>Agent request</button>}
      {selected && !cropping && <>{!isContainer(object) && <Rotate object={object}/>}{([-1, 1] as const).flatMap(sx => ([-1, 1] as const).map(sy => <Resize key={`${sx}:${sy}`} object={object} sx={sx} sy={sy}/>))}</>}
    </div>
    {!cropping && handles.map(([id, position]) => <FlowHandle key={id} id={id} type="source" position={position} className="connector-handle"/>)}
  </>;
}
const nodeTypes = { boardObject: CanvasObject };
/** An object's fill on the canvas, faded by its saved transparency. */
function fillPaint(style: BoardObject['style']) {
  const paint = boardPaint(style.fill, 'fill'), transparency = isFillTransparency(style.fillTransparency) ? style.fillTransparency : 0;
  return transparency && paint !== 'transparent' ? `color-mix(in srgb, ${paint} ${100 - transparency}%, transparent)` : paint;
}
/** A table's cells: each takes text after a double-click on it, and Tab moves between them while typing. */
function TableBody({ object, editing }: { object: BoardObject; editing: boolean }) {
  const editor = useContext(Editing), startTyping = useContext(Typing), grid = useRef<HTMLDivElement>(null), [active, setActive] = useState<[number, number]>([0, 0]);
  const cells = readTable(object.content.text), editable = editing ? 'is-editing nodrag nopan nowheel' : '';
  useEffect(() => {
    const field = grid.current?.querySelector<HTMLTextAreaElement>(`[data-row="${active[0]}"][data-column="${active[1]}"] textarea`);
    if (editing && field && document.activeElement !== field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  }, [editing, active]);
  return <div ref={grid} className="table-grid" style={{ gridTemplateColumns: `repeat(${cells[0].length}, minmax(0, 1fr))` }}
    onDoubleClick={e => { const cell = cellAt(e.target); if (cell) setActive(cell); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Element | null)) startTyping(id => id === object.id ? null : id); }}>
    {cells.map((row, r) => row.map((value, c) => <div key={`${r}:${c}`} className={`table-cell ${r === 0 ? 'is-header' : ''} ${r === cells.length - 1 ? 'is-last-row' : ''} ${c === row.length - 1 ? 'is-last-column' : ''}`} data-row={r} data-column={c}>
      <textarea value={value} readOnly={!editing} tabIndex={editing ? 0 : -1} className={`object-text ${editable}`} aria-label={`Row ${r + 1}, column ${c + 1}`} onFocus={() => setActive([r, c])}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}
        onChange={e => editor.update(object.id, 'text', writeTable(editTable(cells, { type: 'set', row: r, column: c, text: e.target.value })))}/>
    </div>))}
  </div>;
}
/** The table cell an event happened in, as [row, column]. */
function cellAt(target: EventTarget | null): [number, number] | undefined {
  const cell = (target as HTMLElement | null)?.closest?.<HTMLElement>('[data-row]');
  return cell ? [Number(cell.dataset.row), Number(cell.dataset.column)] : undefined;
}
const FILLS: [string, string][] = [['#f6e8a6', 'Yellow'], ['#e2eee6', 'Green'], ['#ffffff', 'White'], ['#f5dcd6', 'Rose'], ['#dce8f5', 'Blue'], ['#f3f5f1', 'Mist']];
const STROKES: [string, string][] = [['#4f6357', 'Moss'], ['#26382f', 'Ink'], ['#a23c2c', 'Red'], ['#2f5f8f', 'Blue']];
type MenuTarget = { type: 'objects'; ids: string[]; cell?: [number, number]; origin?: string } | { type: 'connector'; id: string } | { type: 'canvas' };
function ShapeSvg({ kind, width, height, className, fill, stroke, strokeWidth }: { kind: ShapeKind; width: number; height: number; className?: string; fill: string; stroke: string; strokeWidth: number }) {
  const outline = shapeOutline(kind, width, height);
  return <svg className={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
    <path d={outline.body}/>{outline.details && <path d={outline.details} fill="none"/>}
  </svg>;
}
const BOARD_TOOLS = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'hand', label: 'Hand', key: 'H' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'section', label: 'Section', key: 'S' },
  { id: 'note', label: 'Note', key: 'N' },
  { id: 'pen', label: 'Pen', key: 'P' },
  { id: 'shape', label: 'Shape', key: 'R' },
  { id: 'stickers', label: 'Stickers', key: 'E' },
  { id: 'file', label: 'File', key: 'F' },
  { id: 'discussion', label: 'Discussion', key: 'D' },
] as const;
type BoardTool = typeof BOARD_TOOLS[number]['id'];
type BoardMode = Extract<BoardTool, 'select' | 'hand' | 'pen' | 'text'>;
type BoardPicker = Extract<BoardTool, 'shape' | 'stickers'>;
const nativeToolbarFocus = 'focusGroup' in HTMLElement.prototype;
const MENU_COLUMNS = 5;
const SHAPE_OPTIONS = SHAPE_PICKER.map(kind => ({
  value: kind.id, name: kind.name, icon: <ShapeSvg kind={kind.id} {...kind.icon} fill="none" stroke="currentColor" strokeWidth={1.4}/>,
}));
const STICKER_PICKER = [
  ['😀', 'Grinning face'], ['😂', 'Tears of joy'], ['😍', 'Heart eyes'], ['🤔', 'Thinking face'], ['😎', 'Sunglasses'],
  ['👍', 'Thumbs up'], ['👏', 'Clapping hands'], ['🙌', 'Raised hands'], ['🎉', 'Party popper'], ['❤️', 'Red heart'],
  ['⭐', 'Star'], ['🔥', 'Fire'], ['💡', 'Light bulb'], ['🚀', 'Rocket'], ['✅', 'Check mark'],
].map(([emoji, name]) => ({ value: emoji, name, icon: <span className="picker-emoji">{emoji}</span> }));
/** A toolbar picker grid, worked by pointer or arrow keys; Escape, Tab or a click elsewhere closes it. */
function ToolPicker<T extends string>({ label, open, onClose, onPick, trigger, items }: {
  label: string; open: boolean; onClose: () => void; onPick: (value: T) => void; trigger: ReactNode;
  items: readonly { value: T; name: string; icon: ReactNode }[];
}) {
  const tool = useRef<HTMLDivElement>(null);
  const restoreFocus = () => tool.current?.querySelector('button')?.focus();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!tool.current?.contains(e.target as Element)) onClose(); };
    document.addEventListener('pointerdown', outside, true); return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, onClose]);
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')], at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: MENU_COLUMNS, ArrowUp: -MENU_COLUMNS } as Record<string, number>)[e.key];
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); restoreFocus(); }
    else if (e.key === 'Tab') { restoreFocus(); onClose(); }
    else if (step) { e.preventDefault(); items[Math.min(items.length - 1, Math.max(0, at + step))]?.focus(); }
  }
  return <div ref={tool}>
    {trigger}
    {open && <div className="tool-picker" role="menu" aria-label={label} {...{ focusgroup: 'none' }} onKeyDown={keys}>
      {items.map(({ value, name, icon }, i) => <button key={value} type="button" role="menuitem" aria-label={name} tabIndex={-1} autoFocus={i === 0} onClick={() => { restoreFocus(); onPick(value); }}>
        {icon}
      </button>)}
    </div>}
  </div>;
}
function BoardToolbar({ mode, openPicker, onTool, onClosePicker, onPickShape, onPickSticker }: {
  mode: BoardMode; openPicker: BoardPicker | null; onTool: (tool: BoardTool) => void; onClosePicker: () => void;
  onPickShape: (kind: ShapeKind) => void; onPickSticker: (emoji: string) => void;
}) {
  const [tabTool, setTabTool] = useState<BoardTool>('select');
  function moveToolbarFocus(e: ReactKeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (nativeToolbarFocus || !target.matches('[data-board-tool]')) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-board-tool]'));
    const index = buttons.findIndex(button => button === target);
    const direction = getComputedStyle(e.currentTarget).direction === 'rtl' ? -1 : 1;
    const next = {
      ArrowLeft: (index + buttons.length - direction) % buttons.length,
      ArrowRight: (index + buttons.length + direction) % buttons.length,
      Home: 0, End: buttons.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault(); buttons[next]?.focus();
  }
  return <div className="board-tools" role="toolbar" aria-label="Board tools" {...{ focusgroup: 'toolbar wrap' }} onKeyDown={moveToolbarFocus}>
    {BOARD_TOOLS.map(({ id, label, key }) => {
      const isMode = id === 'select' || id === 'hand' || id === 'pen' || id === 'text';
      const hasPicker = id === 'shape' || id === 'stickers';
      const trigger = <button key={id} type="button" data-board-tool={id} aria-label={label} title={`${label} (${key})`} aria-keyshortcuts={key}
        aria-pressed={isMode ? mode === id : undefined} aria-haspopup={hasPicker ? 'menu' : undefined} aria-expanded={hasPicker ? openPicker === id : undefined}
        tabIndex={nativeToolbarFocus || tabTool === id ? 0 : -1} onFocus={() => setTabTool(id)} onClick={() => onTool(id)}><Icon name={id}/></button>;
      if (id === 'shape') return <ToolPicker key={id} label="Shapes" trigger={trigger} open={openPicker === id} onClose={onClosePicker} onPick={onPickShape} items={SHAPE_OPTIONS}/>;
      if (id === 'stickers') return <ToolPicker key={id} label={label} trigger={trigger} open={openPicker === id} onClose={onClosePicker} onPick={onPickSticker} items={STICKER_PICKER}/>;
      return trigger;
    })}
  </div>;
}
/** Parents come before their contents, as the canvas requires; stacking still follows the board order. */
function nodesFor(board: Board, selected: string[], editing: string | null, me: string, cleared: ReadonlySet<string>): ObjectNode[] {
  const byId = new Map(board.objects.map(o => [o.id, o])), nodes: ObjectNode[] = [], done = new Set<string>();
  const sources = generatedObjectSources(board), reviews = pendingReviews(board), hidden = hiddenMessages(board, cleared);
  const visit = (id: string) => {
    const o = byId.get(id); if (!o || done.has(id)) return;
    done.add(id); if (o.parent) visit(o.parent);
    const messages = messageCount(board, o.id, hidden);
    nodes.push({ id: o.id, type: 'boardObject', data: { object: o, editing: o.id === editing, messages, me, source: sources.get(o.id), review: reviews.get(o.id), mediaType: objectMediaType(board, o) }, position: { x: o.geometry.x, y: o.geometry.y }, width: o.geometry.width, height: o.geometry.height, parentId: o.parent ?? undefined,
      selected: selected.includes(o.id), zIndex: board.order.indexOf(o.id), ariaLabel: objectName(board, o) });
  };
  board.order.forEach(visit);
  return nodes;
}
function edgesFor(board: Board, selected: string | null): Edge[] {
  return board.connections.map(c => {
    const stroke = boardPaint(c.style.stroke, 'outline');
    const marker = { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 };
    return { id: c.id, source: c.ends.source.objectId, sourceHandle: c.ends.source.handle, target: c.ends.target.objectId, targetHandle: c.ends.target.handle, label: c.label || undefined,
      style: { stroke, strokeWidth: 2 }, markerEnd: c.style.arrow !== 'none' ? marker : undefined, markerStart: c.style.arrow === 'both' ? marker : undefined,
      selected: c.id === selected, // A connector shares the layer of its topmost end: above that end's containers, under objects stacked in front of it.
      zIndex: Math.max(board.order.indexOf(c.ends.source.objectId), board.order.indexOf(c.ends.target.objectId)) };
  });
}
async function imageSize(url: string) {
  const image = new Image(); image.src = url;
  try { await image.decode(); } catch { /* Unknown size: use the default box. */ }
  const width = image.naturalWidth || 480, height = image.naturalHeight || 360, { width: w, height: h } = OBJECT_SIZE_LIMITS;
  const scale = Math.min(1, 480 / width, 360 / height), grow = Math.max(1, w.min / (width * scale), h.min / (height * scale));
  return { width: Math.min(w.max, width * scale * grow), height: Math.min(h.max, height * scale * grow) };
}
const extensionTypes: Record<string, string> = Object.fromEntries(Object.entries(ASSET_TYPES).map(([type, ext]) => [ext, type]).concat([['jpeg', 'image/jpeg'], ['markdown', MARKDOWN_TYPE], ['htm', HTML_TYPE]]));
/** The board file type of `file`, from its name when the browser does not know it (as for Markdown). */
const fileType = (file: File) => Object.hasOwn(ASSET_TYPES, file.type) ? file.type : extensionTypes[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? file.type;
const addable = (file: File) => Object.hasOwn(ASSET_TYPES, fileType(file));
async function upload(file: File): Promise<NewAsset> {
  const response = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': fileType(file), 'X-Frames-Asset-Name': encodeURIComponent(file.name) }, body: file, signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `${file.name} could not be uploaded. Try again.`);
  return body as NewAsset;
}
function App({ editor, me, savedCleared }: { editor: Editor; me: string; savedCleared: string[] }) {
  const surface = useRef<HTMLElement>(null);
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot), { board, connected, status } = state;
  const [cleared, clearMessages] = useCleared(board.id, savedCleared);
  const saveStatus = status === 'saved' ? editor.documentStatus : status;
  const [selected, select] = useState<string[]>([]), [editing, startTyping] = useState<string | null>(null), [edge, selectEdge] = useState<string | null>(null), [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const originName = (type: string, o?: BoardObject) => o ? objectName(board, o) : names[type] ?? 'Object';
  const [mode, setMode] = useState<BoardMode>('select');
  const [pen, setPen] = useState<StrokeAppearance>(DEFAULT_STROKE);
  const [textStyle, setTextStyle] = useState(OBJECT_DEFAULTS.text.style);
  const [openPicker, setOpenPicker] = useState<BoardPicker | null>(null);
  const closePicker = useCallback(() => setOpenPicker(null), []);
  const isSelecting = mode === 'select';
  const boardPointers = useRef(new Set<number>());
  const flow = useRef<ReactFlowInstance<ObjectNode>>(null), picker = useRef<HTMLInputElement>(null), drawingSurface = useRef<HTMLDivElement>(null);
  const drawStroke = useCallback((geometry: Geometry, points: StrokePoint[], appearance: StrokeAppearance) => {
    const stroke = newObject(editor.getSnapshot().board, crypto.randomUUID(), 'stroke', geometry, null);
    editor.add({ ...stroke, content: { ...stroke.content, points }, style: { ...stroke.style, fill: 'transparent', ...appearance } });
  }, [editor]);
  const live = selected.filter(id => board.objects.some(o => o.id === id));
  const selectedObject = live.length === 1 ? board.objects.find(o => o.id === live[0]) : undefined;
  const selectedStroke = selectedObject?.type === 'stroke' ? selectedObject : undefined;
  const textObject = selectedObject && hasEditableText(selectedObject) ? selectedObject : undefined;
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; target: MenuTarget } | null>(null);
  /** The open discussion or the list of object discussions. A null object ID opens the board chat. */
  // `selection` is what a Discuss on a selection sends with each message; any other way in sends none.
  const [discussionView, setDiscussionView] = useState<{ objectId: string | null; requestId?: string; revealKey?: string; selection?: string[] } | 'list' | null>(null);
  // A conversation someone else deleted while it was open leads back to the list.
  const openGone = discussionView !== null && discussionView !== 'list' && discussionView.objectId !== null &&
    !board.discussions.some(d => d.origin.objectId === discussionView.objectId) && !board.objects.some(o => o.id === discussionView.objectId);
  useEffect(() => { if (openGone) setDiscussionView('list'); }, [openGone]);
  const boardDiscussionOpen = discussionView !== null && discussionView !== 'list' && discussionView.objectId === null;
  const openDiscussion = useCallback((objectId: string | null, requestId?: string) => { setMenu(null); setDiscussionView({ objectId, requestId, revealKey: crypto.randomUUID() }); }, []);
  const choose = (ids: string[]) => { select(ids); if (ids.length) selectEdge(null); };
  function setBoardMode(next: BoardMode) {
    setMode(next);
    if (next !== 'select') {
      select([]); selectEdge(null); startTyping(null);
    }
  }
  function runTool(id: BoardTool) {
    setMenu(null);
    if (id === 'shape' || id === 'stickers') {
      setOpenPicker(open => open === id ? null : id);
      return;
    }
    closePicker();
    switch (id) {
      case 'select': case 'hand': case 'pen': case 'text': setBoardMode(id); break;
      case 'note': setBoardMode('select'); add(id); break;
      case 'section': setBoardMode('select'); section(); break;
      case 'file': picker.current?.click(); break;
      case 'discussion': openDiscussion(null); break;
    }
  }
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => { if (editor.hasUnsaved()) e.preventDefault(); };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      const { id, revision } = editor.getSnapshot().board;
      let reachable = false;
      try {
        const query = new URLSearchParams({ board: id, after: String(revision) });
        const response = await fetch(`/api/board?${query}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
        reachable = response.status === 204 || (response.status === 200 && editor.receive(parseBoard(await response.text())));
      } catch { /* A timeout, invalid board or network failure leaves the draft disconnected. */ }
      if (!controller.signal.aborted) {
        editor.setConnected(reachable);
        timer = setTimeout(sync, 750);
      }
    }
    timer = setTimeout(sync, 750);
    window.addEventListener('beforeunload', before);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('beforeunload', before);
      editor.dispose();
    };
  }, [editor]);
  useEffect(() => {
    const release = (e: PointerEvent) => { boardPointers.current.delete(e.pointerId); };
    const clear = () => boardPointers.current.clear();
    const recover = (e: PointerEvent) => { if (!e.buttons) release(e); };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('pointermove', recover, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('pointermove', recover, true);
      window.removeEventListener('blur', clear);
    };
  }, []);
  /** Each paste of the same copy lands one step further along, so copies never hide each other. */
  const pastes = useRef(0), lastClip = useRef<Clip | null>(null);
  function place(clip: Clip, step: number) {
    const { roots, missing } = editor.paste(clip, { x: 24 * step, y: 24 * step });
    if (roots.length) choose(roots);
    if (missing) setNotice(`${missing === 1 ? 'A picture' : `${missing} pictures`} from another board could not be pasted.`);
  }
  useEffect(() => {
    // Typing fields keep the browser's own copy and paste.
    const editableText = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('input:not([readonly],[type=color]), textarea:not([readonly]), [contenteditable]:not([contenteditable=false])');
    const typing = (target: EventTarget | null) => editableText(target) || !!(target as HTMLElement | null)?.closest?.('select, input[type=color]');
    const copy = (e: ClipboardEvent) => {
      // Text highlighted on the page keeps the browser's copy.
      if (typing(e.target) || !live.length || !e.clipboardData || !window.getSelection()?.isCollapsed) return;
      const clip = copyObjects(board, live); e.preventDefault(); pastes.current = 0; lastClip.current = clip;
      e.clipboardData.setData(CLIP_TYPE, writeClip(clip));
      e.clipboardData.setData('text/plain', clip.objects.map(o => o.content.text).filter(Boolean).join('\n'));
    };
    const paste = (e: ClipboardEvent) => {
      if (typing(e.target)) return;
      const clip = readClip(e.clipboardData?.getData(CLIP_TYPE) ?? '');
      if (clip) { e.preventDefault(); place(clip, ++pastes.current); return; }
      const files = [...e.clipboardData?.files ?? []].filter(addable);
      if (files.length) { e.preventDefault(); void addFiles(files, undefined, live.length === 1 ? live[0] : undefined); }
    };
    const removeSelection = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.defaultPrevented || e.isComposing || e.repeat ||
        e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || editableText(e.target) || (e.target as HTMLElement | null)?.closest?.('dialog') || boardPointers.current.size) return;
      if (!live.length && !edge) return;
      e.preventDefault();
      setMenu(null);
      if (live.length) remove(live);
      else if (edge) { editor.disconnect(edge); selectEdge(null); }
    };
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || typing(e.target)) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'd' && live.length) {
        e.preventDefault(); place(copyObjects(board, live), 1);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && !boardPointers.current.size) {
        const shortcut = BOARD_TOOLS.find(tool => tool.key.toLowerCase() === key);
        if (shortcut) { e.preventDefault(); runTool(shortcut.id); }
        else if (key === 'escape' && !isSelecting) runTool('select');
      }
    };
    window.addEventListener('copy', copy); window.addEventListener('paste', paste); window.addEventListener('keydown', keys);
    window.addEventListener('keydown', removeSelection, true);
    return () => {
      window.removeEventListener('copy', copy); window.removeEventListener('paste', paste); window.removeEventListener('keydown', keys);
      window.removeEventListener('keydown', removeSelection, true);
    };
  });
  const viewCenter = () => flow.current?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) ?? { x: 200, y: 200 };
  function addTextBox(geometry: Geometry) {
    const id = crypto.randomUUID();
    editor.add({ ...newObject(editor.getSnapshot().board, id, 'text', geometry, null), style: textStyle });
    setBoardMode('select'); choose([id]); startTyping(id);
  }
  function add(type: 'note' | 'shape', shape?: ShapeKind) {
    const point = viewCenter(), id = crypto.randomUUID(), offset = board.objects.length % 5 * 22, now = new Date().toISOString();
    const size = shape ? shapeSize(shape) : { width: 240, height: 180 };
    const next: BoardObject = { id, type, content: shape ? { text: '', shape } : { text: '' }, geometry: { x: point.x - size.width / 2 + offset, y: point.y - size.height / 2 + offset, ...size, rotation: 0 },
      style: { fill: type === 'note' ? '#f6e8a6' : type === 'shape' ? '#e2eee6' : 'transparent', stroke: type === 'shape' ? '#8ba593' : 'transparent', color: '#26382f' },
      incarnation: 0, revision: 0, versions: { text: 0, geometry: 0, style: 0 }, provenance: { createdBy: board.ownerId, createdAt: now, updatedBy: board.ownerId, updatedAt: now } };
    editor.add(next); choose([id]); startTyping(id);
  }
  function addSticker(emoji: string) {
    const point = viewCenter(), id = crypto.randomUUID(), size = 96, offset = board.objects.length % 5 * 22;
    const geometry = { x: point.x - size / 2 + offset, y: point.y - size / 2 + offset, width: size, height: size, rotation: 0 };
    editor.add({ ...newObject(board, id, 'sticker', geometry, null), content: { text: emoji } });
    choose([id]); startTyping(null);
  }
  function section() {
    const wrapped = live.length ? editor.group(live, 'section') : undefined;
    if (wrapped) return choose([wrapped]);
    if (live.length) return setNotice('Only objects in the same section or group can share a new section.');
    const point = viewCenter(), id = crypto.randomUUID();
    const geometry = { x: point.x - 320, y: point.y - 210, width: 640, height: 420, rotation: 0 };
    editor.add(newObject(board, id, 'section', geometry, null), 0);
    choose([id]);
    // Keep the title in view when the default frame is wider or taller than the canvas.
    const canvas = surface.current?.getBoundingClientRect(), instance = flow.current;
    if (!canvas || !instance) return;
    const titleSpace = 36;
    const titledFrame = { ...geometry, y: geometry.y - titleSpace, height: geometry.height + titleSpace };
    const topLeft = instance.flowToScreenPosition(titledFrame);
    if (topLeft.x < canvas.left || topLeft.y < canvas.top) {
      void instance.fitBounds(titledFrame, { padding: '14%', duration: 180 });
    }
  }
  /** Adds documents and images. Images a Markdown document names show in it when they come with it or land on it (`onto`). */
  async function addFiles(files: File[], at?: { x: number; y: number }, onto?: string) {
    try {
      const documents = files.filter(f => isDocumentType(fileType(f))), pictures = files.filter(f => isImageType(fileType(f)));
      const uploaded = await Promise.all(pictures.map(async file => {
        const asset = await upload(file);
        if (!previews.has(asset.id)) previews.set(asset.id, URL.createObjectURL(file));
        return asset;
      }));
      const shown = new Set<string>(), added: string[] = [];
      const current = editor.getSnapshot().board, target = current.objects.find(o => o.id === onto && o.type === 'document');
      const targetAsset = target && current.assets[String(target.content.assetId)];
      if (target && targetAsset?.mediaType === MARKDOWN_TYPE && uploaded.length) {
        // An unreadable document links nothing, so its images still land on the board.
        const source = await markdownSource(targetAsset.id, assetUrl(targetAsset.id)).catch(() => '');
        const images = matchImages(source, uploaded);
        for (const image of Object.values(images)) shown.add(image.id);
        editor.attachImages(target.id, images);
        if (shown.size) added.push(target.id);
      }
      const point = at ?? viewCenter(), step = (i: number) => ({ x: point.x + i * 32, y: point.y + i * 32 });
      for (const file of documents) {
        const [asset, source] = await Promise.all([upload(file), fileType(file) === MARKDOWN_TYPE ? file.text() : undefined]);
        if (source !== undefined) rememberSource(asset.id, source);
        const images = source === undefined ? {} : matchImages(source, uploaded);
        for (const image of Object.values(images)) shown.add(image.id);
        const width = 560, height = 720, p = step(added.length);
        added.push(editor.addDocument(asset, images, { x: p.x - width / 2, y: p.y - height / 2, width, height }));
      }
      for (const asset of uploaded.filter(a => !shown.has(a.id))) {
        const size = await imageSize(previews.get(asset.id)!), p = step(added.length);
        added.push(editor.addImage(asset, { x: p.x - size.width / 2, y: p.y - size.height / 2, ...size }));
      }
      choose(added); setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  function drop(e: DragEvent) {
    const files = [...e.dataTransfer.files].filter(addable);
    if (!files.length) return;
    const onto = (e.target as Element | null)?.closest?.('.react-flow__node')?.getAttribute('data-id') ?? undefined;
    e.preventDefault(); void addFiles(files, flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY }), onto);
  }
  /** After a drag, an object belongs to the innermost section under its center, or stays in its group while inside it. */
  function settle(ids: string[]) {
    const current = editor.getSnapshot().board, depth = (o: BoardObject) => { let d = 0; for (let p = o.parent; p; p = current.objects.find(x => x.id === p)?.parent) d++; return d; };
    for (const id of ids) {
      const moving = current.objects.find(o => o.id === id); if (!moving) continue;
      const g = editor.absolute(id), c = { x: g.x + g.width / 2, y: g.y + g.height / 2 }, inside = new Set(subtree(current, id));
      const target = current.objects.filter(o => !inside.has(o.id) && (o.type === 'section' || o.id === moving.parent)).filter(o => {
        const a = editor.absolute(o.id); return c.x >= a.x && c.x <= a.x + a.width && c.y >= a.y && c.y <= a.y + a.height;
      }).sort((p, q) => depth(q) - depth(p))[0];
      editor.reparent(id, target?.id ?? null);
    }
  }
  /** Saves a board file with its original name and bytes, as the host serves it to every browser. */
  function download(object: BoardObject) {
    const link = document.createElement('a');
    const name = object.type === 'document' ? object.content.text : '';
    link.href = `/api/assets/${String(object.content.assetId)}${name ? '' : '?download'}`;
    link.download = name;
    document.body.append(link); link.click(); link.remove();
  }
  function remove(ids: string[]) { for (const id of ids) editor.remove(id); choose([]); }
  /** Opens the menu for objects, keeping a selection the pointer is on, or selecting the object under it. */
  function openObjectMenu(e: { preventDefault(): void; clientX: number; clientY: number; target: EventTarget | null }, id: string) {
    e.preventDefault();
    const ids = live.includes(id) ? live : [id];
    choose(ids); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'objects', ids, cell: ids.length === 1 ? cellAt(e.target) : undefined, origin: id } });
  }
  /** Inserts or deletes table rows and columns; the table grows or shrinks with them so its cells keep their size. */
  function editCells(o: BoardObject, edit: TableEdit) {
    const cells = readTable(o.content.text), next = editTable(cells, edit), { width, height } = OBJECT_SIZE_LIMITS;
    const clamp = (v: number, limit: { min: number; max: number }) => Math.min(limit.max, Math.max(limit.min, Math.round(v)));
    editor.update(o.id, 'text', writeTable(next));
    editor.update(o.id, 'geometry', { width: clamp(o.geometry.width * next[0].length / cells[0].length, width), height: clamp(o.geometry.height * next.length / cells.length, height) });
  }
  /** `origin` is the object under the pointer: a discussion of a selection starts there and sends the others as its selection. */
  function objectMenu(ids: string[], cell?: [number, number], origin = ids[0]) {
    const objects = ids.map(id => board.objects.find(o => o.id === id)).filter((o): o is BoardObject => !!o), single = objects.length === 1 ? objects[0] : undefined;
    const colourable = objects.filter(o => !['text', 'image', 'document', 'group', 'sticker'].includes(o.type)), byOrder = [...ids].sort((a, b) => board.order.indexOf(a) - board.order.indexOf(b));
    const strokesOnly = colourable.every(o => o.type === 'stroke');
    const run = (action: () => void) => () => { action(); setMenu(null); };
    /** Moves one layer, unless the neighbour it would pass is also being moved: selected objects keep their order among themselves. */
    const step = (id: string, direction: -1 | 1) => { const order = editor.getSnapshot().board.order; if (!ids.includes(order[order.indexOf(id) + direction])) editor.layer(id, direction); };
    const table = single && single.type === 'shape' && shapeKind(single) === 'table' && cell ? readTable(single.content.text) : undefined;
    const name = (actor: string) => board.participants[actor]?.name ?? 'Someone';
    return <>
      <MenuItem onSelect={run(() => editor.arrange(ids, 'front'))}>Bring to front</MenuItem>
      <MenuItem onSelect={run(() => [...byOrder].reverse().forEach(id => step(id, 1)))}>Bring forward</MenuItem>
      <MenuItem onSelect={run(() => byOrder.forEach(id => step(id, -1)))}>Send backward</MenuItem>
      <MenuItem onSelect={run(() => editor.arrange(ids, 'back'))}>Send to back</MenuItem>
      <Separator/>
      <MenuItem onSelect={run(() => { lastClip.current = copyObjects(board, ids); pastes.current = 0; document.execCommand('copy'); })}>Copy</MenuItem>
      <MenuItem disabled={!lastClip.current} onSelect={run(() => { if (lastClip.current) place(lastClip.current, ++pastes.current); })}>Paste</MenuItem>
      <MenuItem onSelect={run(() => place(copyObjects(board, ids), 1))}>Duplicate</MenuItem>
      {single && <><Separator/><MenuItem onSelect={run(() => setRenaming(single.id))}>Rename</MenuItem><MenuItem onSelect={run(() => openDiscussion(single.id))}>Discuss</MenuItem>
        {(single.type === 'document' || single.type === 'image') && <MenuItem disabled={single.type === 'document' && !editor.hasSavedDocumentAsset(single)}
          onSelect={run(() => download(single))}>Download</MenuItem>}</>}
      {(ids.length > 1 || single?.type === 'group') && <><Separator/>
        {ids.length > 1 && <MenuItem onSelect={run(() => { setMenu(null); setDiscussionView({ objectId: origin, selection: ids.filter(id => id !== origin) }); })}>Discuss</MenuItem>}
        {ids.length > 1 && <MenuItem onSelect={run(() => { const id = editor.group(ids); if (id) choose([id]); else setNotice('Only objects in the same section or group can be grouped.'); })}>Group</MenuItem>}
        {single?.type === 'group' && <MenuItem onSelect={run(() => { editor.ungroup(single.id); choose([]); })}>Ungroup</MenuItem>}
      </>}
      {single && table && cell && <><Separator/>
        <MenuItem onSelect={run(() => editCells(single, { type: 'insert-row', at: cell[0] }))}>Insert row above</MenuItem>
        <MenuItem onSelect={run(() => editCells(single, { type: 'insert-row', at: cell[0] + 1 }))}>Insert row below</MenuItem>
        <MenuItem onSelect={run(() => editCells(single, { type: 'insert-column', at: cell[1] }))}>Insert column left</MenuItem>
        <MenuItem onSelect={run(() => editCells(single, { type: 'insert-column', at: cell[1] + 1 }))}>Insert column right</MenuItem>
        <MenuItem disabled={table.length < 2} onSelect={run(() => editCells(single, { type: 'delete-row', at: cell[0] }))}>Delete row</MenuItem>
        <MenuItem disabled={table[0].length < 2} onSelect={run(() => editCells(single, { type: 'delete-column', at: cell[1] }))}>Delete column</MenuItem>
      </>}
      {colourable.length > 0 && <><Separator/><Swatches label="Colour" colors={strokesOnly ? STROKES : FILLS} value={single?.style[strokesOnly ? 'stroke' : 'fill']}
        onSelect={color => { for (const o of colourable) editor.update(o.id, 'style', o.type === 'stroke' ? { stroke: color } : { fill: color }); setMenu(null); }}/>
        {!strokesOnly && <Slider label="Transparency" value={single && isFillTransparency(single.style.fillTransparency) ? single.style.fillTransparency : 0}
          onChange={fillTransparency => { for (const o of colourable) if (o.type !== 'stroke') editor.update(o.id, 'style', { fillTransparency }); }}/>}</>}
      <Separator/>
      <MenuItem danger onSelect={run(() => remove(ids))}>Delete</MenuItem>
      {single && single.revision > 0 && <div className="object-attribution">
        <time dateTime={single.provenance.createdAt} title={new Date(single.provenance.createdAt).toLocaleString()}>Created by {name(single.provenance.createdBy)}</time>
        {(single.provenance.updatedBy !== single.provenance.createdBy || single.provenance.updatedAt !== single.provenance.createdAt) &&
          <time dateTime={single.provenance.updatedAt} title={new Date(single.provenance.updatedAt).toLocaleString()}>Edited by {name(single.provenance.updatedBy)}</time>}
      </div>}
    </>;
  }
  function connectorMenu(id: string) {
    const c = board.connections.find(x => x.id === id); if (!c) return null;
    return <>
      <Choices label="Arrow" options={[['none', 'None'], ['end', 'End'], ['both', 'Both']]} value={c.style.arrow} onSelect={arrow => editor.updateConnection(id, 'style', { arrow })}/>
      <Swatches label="Colour" colors={STROKES} value={c.style.stroke} onSelect={stroke => editor.updateConnection(id, 'style', { stroke })}/>
      <input className="menu-label" aria-label="Label" placeholder="Label" value={c.label} maxLength={1000} onChange={e => editor.updateConnection(id, 'label', e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') setMenu(null); }}/>
      <Separator/>
      <MenuItem danger onSelect={() => { editor.disconnect(id); selectEdge(null); setMenu(null); }}>Delete</MenuItem>
    </>;
  }
  function fit() {
    if (!board.objects.length) return;
    const objects = board.objects.map(o => {
      const geometry = editor.absolute(o.id);
      if (o.type !== 'section' || !isTextSize(o.style.textSize)) return { geometry };
      const titleSpace = Math.ceil(o.style.textSize * 1.3) + 14;
      return { geometry: { ...geometry, y: geometry.y - titleSpace, height: geometry.height + titleSpace } };
    });
    void flow.current?.fitBounds(bounds(objects), { padding: '14%', duration: 180 });
  }
  return <Editing.Provider value={editor}><Typing.Provider value={startTyping}><Discussing.Provider value={openDiscussion}><main>
    <header className="app-header"><strong className="wordmark">FRAMES</strong><h1 title={board.title}>{board.title}</h1><div className="save-actions">
      <NameField board={board} me={me} onRename={name => editor.rename(me, name)} onProblem={setNotice}/>
      <button aria-pressed={boardDiscussionOpen}
        onClick={() => boardDiscussionOpen ? setDiscussionView(null) : openDiscussion(null)}><Icon name="discussion"/>Discussions</button>
      <span role="status" data-state={connected ? saveStatus : 'disconnected'}>{connected ? ({ saved: 'Saved', unsaved: 'Unsaved', saving: 'Saving…', error: 'Not saved' })[saveStatus] : 'Disconnected'}</span>
      <button className="primary" disabled={!connected || state.conflict || status === 'saved' || status === 'saving'} onClick={() => void editor.save()}>Save</button>
    </div></header>
    {state.error && connected && <div className="save-error" role="alert"><span>{state.error}</span><button onClick={() => state.conflict ? location.reload() : void editor.save()}>{state.conflict ? 'Reload saved board' : 'Retry'}</button></div>}
    {!(state.error && connected) && notice && <div className="save-error" role="alert"><span>{notice}</span><button className="icon-button" aria-label="Dismiss" onClick={() => setNotice('')}><Icon name="close"/></button></div>}
    <section ref={surface} className="board-surface" aria-label="Board canvas" onPointerDownCapture={e => {
      if (e.target instanceof Element && drawingSurface.current?.contains(e.target)) boardPointers.current.add(e.pointerId);
    }} onKeyDown={e => {
      const id = (e.target as HTMLElement).matches('.react-flow__node') ? (e.target as HTMLElement).dataset.id : undefined, o = board.objects.find(x => x.id === id);
      if (isSelecting && e.key === 'Enter' && o && (o.type === 'section' || typeable(o, null, objectMediaType(board, o)))) { e.preventDefault(); startTyping(o.id); }
      if (o && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
        const box = (e.target as HTMLElement).getBoundingClientRect();
        openObjectMenu({ preventDefault: () => e.preventDefault(), clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, target: null }, o.id);
      }
    }} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={drop}>
      <ReactFlow<ObjectNode> ref={drawingSurface} tabIndex={-1} nodes={nodesFor(board, live, editing, me, cleared)} edges={edgesFor(board, edge)} nodeTypes={nodeTypes} zIndexMode="manual" onInit={instance => { flow.current = instance; if (board.objects.length) requestAnimationFrame(fit); }}
        className={`${mode}-tool`} panOnDrag={mode === 'hand'} selectionOnDrag={isSelecting} selectionKeyCode={isSelecting ? 'Shift' : null}
        panActivationKeyCode={mode === 'pen' || mode === 'text' ? null : 'Space'} zoomOnDoubleClick={mode !== 'pen' && mode !== 'text'}
        nodesDraggable={isSelecting} nodesConnectable={isSelecting} elementsSelectable={isSelecting}
        connectionMode={ConnectionMode.Loose} edgesReconnectable={isSelecting} deleteKeyCode={null} multiSelectionKeyCode={['Shift', 'Meta', 'Control']} minZoom={0.15} maxZoom={2.5}
        onConnect={c => { if (c.source && c.target && c.source !== c.target) { selectEdge(editor.connect(c.source, c.target, (c.sourceHandle ?? 'right') as Handle, (c.targetHandle ?? 'left') as Handle)); select([]); } }}
        onReconnect={(old, c) => {
          const link = board.connections.find(x => x.id === old.id);
          if (link && c.source && c.target && c.source !== c.target) editor.updateConnection(link.id, 'ends', { source: { ...link.ends.source, objectId: c.source, handle: c.sourceHandle ?? link.ends.source.handle }, target: { ...link.ends.target, objectId: c.target, handle: c.targetHandle ?? link.ends.target.handle } });
        }}
        onNodeDoubleClick={(e, n) => { const o = n.data.object; if (isSelecting && typeable(o, e.target, n.data.mediaType)) startTyping(o.id); }}
        onEdgeClick={(_, e) => { selectEdge(e.id); select([]); }}
        onNodeContextMenu={(e, n) => openObjectMenu(e, n.id)}
        onSelectionContextMenu={(e, nodes) => { e.preventDefault(); const ids = nodes.map(n => n.id); choose(ids); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'objects', ids } }); }}
        onEdgeContextMenu={(e, link) => { e.preventDefault(); selectEdge(link.id); select([]); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'connector', id: link.id } }); }}
        onPaneContextMenu={e => { if (!lastClip.current) return; e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'canvas' } }); }}
        onNodeDragStart={() => editor.beginGesture()} onNodeDragStop={(_, __, dragged) => { settle(dragged.map(n => n.id)); editor.endGesture(); }}
        onPaneClick={() => { select([]); selectEdge(null); }}
        onNodesChange={changes => {
          let next = live;
          for (const c of changes) {
            if (c.type === 'select') next = c.selected ? (next.includes(c.id) ? next : [...next, c.id]) : next.filter(id => id !== c.id);
            else if (c.type === 'position' && c.position) editor.update(c.id, 'geometry', { x: c.position.x, y: c.position.y });
          }
          if (next.length !== live.length || next.some((id, i) => id !== live[i])) choose(next);
        }}>
        <Background gap={24}/>
        {mode === 'pen' && <PenDrawing surface={drawingSurface} flow={flow} appearance={pen} onDraw={drawStroke}/>}
        {mode === 'text' && <TextBoxDrawing flow={flow} onDraw={addTextBox} onCancel={() => setBoardMode('select')}/>}
        <Controls showInteractive={false} showFitView={false}>
          <ControlButton aria-label="Fit board" title="Fit board" onClick={fit}><Icon name="fit"/></ControlButton>
        </Controls>
      </ReactFlow>
      {!openPicker && mode === 'pen' && <PenFormatting appearance={pen} onChange={patch => setPen(current => ({ ...current, ...patch }))}/>}
      {!openPicker && isSelecting && selectedStroke && <PenFormatting appearance={strokeAppearance(selectedStroke.style)}
        onChange={patch => editor.update(selectedStroke.id, 'style', patch)}/>}
      {mode === 'text' && !openPicker && <TextBoxFormatting style={textStyle}
        onChange={patch => setTextStyle(current => ({ ...current, ...patch }))}/>}
      {isSelecting && textObject && !openPicker && (textObject.type === 'text'
        ? <TextBoxFormatting style={textObject.style} editing={editing === textObject.id} onChange={style => editor.update(textObject.id, 'style', style)}/>
        : <TextFormatting object={textObject} onChange={style => editor.update(textObject.id, 'style', style)}/>)}
      <div className="edit-actions" role="toolbar" aria-label="Edit actions">
        <button type="button" aria-label="Undo" title="Undo" disabled={!editor.canUndo} onClick={() => { choose([]); selectEdge(null); void editor.reverse('undo'); }}><Icon name="undo"/></button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!editor.canRedo} onClick={() => { choose([]); selectEdge(null); void editor.reverse('redo'); }}><Icon name="redo"/></button>
        <button type="button" aria-label="Delete" title="Delete" disabled={!live.length && !edge} onClick={() => {
          if (live.length) remove(live); else if (edge) { editor.disconnect(edge); selectEdge(null); }
        }}><Icon name="delete"/></button>
      </div>
      <BoardToolbar mode={mode} openPicker={openPicker} onTool={runTool} onClosePicker={closePicker}
        onPickShape={kind => { closePicker(); setBoardMode('select'); add('shape', kind); }}
        onPickSticker={emoji => { closePicker(); setBoardMode('select'); addSticker(emoji); }}/>
      <input ref={picker} type="file" hidden multiple accept={[...Object.keys(ASSET_TYPES), '.md', '.markdown', '.html', '.htm'].join(',')} onChange={e => {
        const files = [...e.target.files ?? []].filter(addable); e.target.value = '';
        if (files.length) { setBoardMode('select'); void addFiles(files); }
      }}/>
      {renaming && board.objects.some(o => o.id === renaming) && <ObjectRename key={renaming} object={board.objects.find(o => o.id === renaming)!} onClose={() => setRenaming(null)} onSave={value => { editor.update(renaming, 'name', value); setRenaming(null); }}/>}
      {discussionView === 'list' && <DiscussionList board={board} cleared={cleared} name={originName} onClose={() => setDiscussionView(null)} onBack={() => openDiscussion(null)} onOpen={objectId => {
        openDiscussion(objectId); if (board.objects.some(o => o.id === objectId)) choose([objectId]);
      }}/>}
      {discussionView && discussionView !== 'list' && !openGone && <DiscussionPanel onRename={() => setRenaming(discussionView.objectId)} key={discussionView.objectId === null ? 'board' : 'object-' + discussionView.objectId} board={board} me={me} objectId={discussionView.objectId} name={originName}
        requestId={discussionView.requestId} revealKey={discussionView.revealKey} onClose={() => setDiscussionView(null)} onBack={() => setDiscussionView('list')} onSend={(text, replyTo) => editor.post(discussionView.objectId, text, discussionView.selection ?? [], replyTo)}
        onReact={(id, emoji, active) => editor.react(id, emoji, me, active)}
        onArchive={archived => { editor.archive(discussionView.objectId!, archived); if (archived) setDiscussionView('list'); }}
        onDelete={() => { editor.deleteDiscussion(discussionView.objectId!); setDiscussionView('list'); }}
        cleared={cleared} onClear={async ids => { await clearMessages(ids); setDiscussionView(view => view && view !== 'list' ? { ...view, requestId: undefined } : view); }}
        onResolve={(taskId, conflict, choice) => editor.resolve(taskId, conflict, choice)}
        onReveal={id => { choose([id]); void flow.current?.fitView({ nodes: [{ id }], maxZoom: 1, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200 }); }}/>}
      {menu && <ContextMenu at={menu.at} label={menu.target.type === 'connector' ? 'Connector' : menu.target.type === 'canvas' ? 'Canvas' : 'Objects'} onClose={() => setMenu(null)}>
        {menu.target.type === 'objects' ? objectMenu(menu.target.ids, menu.target.cell, menu.target.origin) : menu.target.type === 'connector' ? connectorMenu(menu.target.id) :
          <MenuItem onSelect={() => { if (lastClip.current) place(lastClip.current, ++pastes.current); setMenu(null); }}>Paste</MenuItem>}
      </ContextMenu>}
    </section>
  </main></Discussing.Provider></Typing.Provider></Editing.Provider>;
}
const root = createRoot(document.getElementById('root')!);
root.render(<main><header className="app-header"><strong className="wordmark">FRAMES</strong><span role="status">Opening…</span></header></main>);
const opening = 'Could not open the board. Check that the FRAMES host is running, then retry.';
Promise.all([
  fetch('/api/board').then(async response => { if (!response.ok) throw new Error(opening); return parseBoard(await response.text()); }),
  fetch('/api/me').then(async response => { if (!response.ok) throw new Error(opening); return (await response.json() as { id: string }).id; }),
  fetch('/api/cleared').then(async response => { if (!response.ok) throw new Error(opening); return await response.json() as string[]; }),
]).then(([board, me, cleared]) => root.render(<App editor={new Editor(board)} me={me} savedCleared={cleared}/>))
  .catch(error => root.render(<main><header className="app-header"><strong className="wordmark">FRAMES</strong></header><div className="save-error" role="alert">{String(error.message)}<button onClick={() => location.reload()}>Retry</button></div></main>));

function ObjectRename({ object, onClose, onSave }: { object: BoardObject; onClose: () => void; onSave: (name: string) => void }) {
 const openedAt = useRef(versionOf(object, 'name'));
 const [error, setError] = useState('');
 const [value, setValue] = useState(object.name ?? ''), dialog = useRef<HTMLDialogElement>(null);
 useEffect(() => { const trigger = document.activeElement as HTMLElement | null; dialog.current?.showModal(); return () => trigger?.focus(); }, []);
 // Close the modal before it unmounts, so it never lingers in the top layer.
 const close = () => { dialog.current?.close(); onClose(); };
 return <dialog ref={dialog} aria-label="Rename object" onCancel={e => { e.preventDefault(); close(); }}><form className="rename-object" onPointerDown={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); if (versionOf(object, 'name') !== openedAt.current) { setError('This name has newer changes. Close and reopen Rename.'); return; } dialog.current?.close(); onSave(value.trim()); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
 <input autoFocus aria-label="Object name" maxLength={120} value={value} onChange={e => setValue(e.target.value)} onFocus={e => e.currentTarget.select()}/>
 <button type="submit">Save</button><button type="button" onClick={close}>Cancel</button>{error && <p role="alert">{error}</p>}
 </form></dialog>;
}
