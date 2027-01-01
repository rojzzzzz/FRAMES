import { createContext, memo, useContext, useEffect, useCallback, useRef, useState, useSyncExternalStore, type ChangeEvent, type CSSProperties, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type SetStateAction } from 'react';
import { Handle as FlowHandle, Position, useReactFlow, useUpdateNodeInternals, useViewport, type Node, type NodeProps } from '@xyflow/react';
import { clone, CONTAINER_TYPES, HTML_TYPE, MARKDOWN_TYPE, objectTypeName, shapeKind, type BoardObject, type Geometry, type Handle } from '../domain/board';
import type { Editor } from './editor';
import { keyDrag, normalizeRotation, resizeGeometry, type ResizeRule } from './geometry';
import { linkBox, resizeRule } from './link-box';
import { ImageBody } from './image-crop';
import { DocumentBody, HtmlDocumentBody } from './document';
import { assetUrl, uploadAsset, useAssetUrls } from './board-assets';
import { editTable, readTable, writeTable } from './table';
import { ShapeSvg } from './shape-svg';
import { Icon } from './icon';
import { LinkedText } from './text-links';
import { findUrls } from './text-urls';
import { held, pressed, SHORTCUTS } from './shortcuts';
import { StrokeBody } from './pen';
import { LinkBody, previewFiles } from './link-card';
import { hasEditableText, textProperties } from './text-formatting';
import { boardPaint, fillPaint } from './theme';
import { usePreferences } from './preferences';
import { ObjectCorner, useAgentsOn, useCorner } from './object-actions';
import { AgentBadges } from './agent-badge';

export type ObjectNode = Node<{ object: BoardObject; overImage?: boolean; editing: boolean; messages: number; me: string; pulseKey?: number; mediaType?: string | undefined; review?: { objectId: string | null; requestId: string } | undefined; live?: boolean }, 'boardObject'>;
export const EditorContext = createContext<Editor>(null!);
export const TypingContext = createContext<Dispatch<SetStateAction<string | null>>>(() => {});
/** Something an object draws from the editor rather than from its `data`: the object redraws when what `read` returns changes. */
function useEditorValue<T>(read: (editor: Editor) => T): T {
  const editor = useContext(EditorContext);
  return useSyncExternalStore(editor.subscribe, () => read(editor));
}
export const DiscussionContext = createContext<(objectId: string | null, requestId?: string) => void>(() => {});
const handles: [Handle, Position][] = [['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left]];
/** While a handle is held, the page of a live link under it must not take the pointer from the gesture. */
const holding = (handle: HTMLElement, on: boolean) => handle.closest<HTMLElement>('.canvas-object')?.toggleAttribute('data-gesture', on);
const KEY_STEPS: Partial<Record<string, readonly [number, number]>> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
/** A corner of the box the object shows: it starts from that box, and a rule can lock its proportions. */
function Resize({ object, box, rule, sx, sy }: { object: BoardObject; box: Geometry; rule: ResizeRule | undefined; sx: -1 | 1; sy: -1 | 1 }) {
  const editor = useContext(EditorContext), { zoom } = useViewport();
  const { snapToGrid } = usePreferences();
  const gesture = useRef<{ x: number; y: number; start: Geometry; zoom: number } | null>(null);
  function down(e: ReactPointerEvent<HTMLButtonElement>) {
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); holding(e.currentTarget, true);
    gesture.current = { x: e.clientX, y: e.clientY, start: clone(box), zoom }; editor.beginGesture();
  }
  function end(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!gesture.current) return;
    gesture.current = null; editor.endGesture(); holding(e.currentTarget, false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  // The arrow keys move this corner 20 px, or 100 with Shift, as one undoable change.
  function key(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const by = KEY_STEPS[e.key];
    if (!by || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    const step = e.shiftKey ? 100 : 20, { dx, dy } = keyDrag(box, by[0] * step, by[1] * step, sx, sy, rule);
    editor.beginGesture(); editor.update(object.id, 'geometry', resizeGeometry(clone(box), dx, dy, sx, sy, snapToGrid, rule)); editor.endGesture();
  }
  return <button style={{ '--inverse': 1 / zoom } as CSSProperties} className={`resize nodrag nopan ${sx > 0 ? 'east' : 'west'} ${sy > 0 ? 'south' : 'north'}`} aria-label={`Resize ${sx > 0 ? 'right' : 'left'} ${sy > 0 ? 'bottom' : 'top'}`}
    onPointerDown={down} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={key}
    onPointerMove={e => { const g = gesture.current; if (g) editor.update(object.id, 'geometry', resizeGeometry(g.start, (e.clientX - g.x) / g.zoom, (e.clientY - g.y) / g.zoom, sx, sy, snapToGrid, rule)); }}/>;
}
function Rotate({ object, box }: { object: BoardObject; box: Geometry }) {
  const editor = useContext(EditorContext), flow = useReactFlow(), { zoom } = useViewport();
  const gesture = useRef<{ geometry: Geometry; center: { x: number; y: number }; angle: number } | null>(null);
  const angle = (x: number, y: number, c: { x: number; y: number }) => Math.atan2(y - c.y, x - c.x) * 180 / Math.PI;
  function end(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!gesture.current) return;
    gesture.current = null; editor.endGesture(); holding(e.currentTarget, false); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  return <button style={{ '--inverse': 1 / zoom } as CSSProperties} className="rotate nodrag nopan" aria-label="Rotate object" onPointerDown={e => {
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); holding(e.currentTarget, true);
    const g = editor.absolute(object.id), center = flow.flowToScreenPosition({ x: g.x + box.width / 2, y: g.y + box.height / 2 });
    gesture.current = { geometry: clone(object.geometry), center, angle: angle(e.clientX, e.clientY, center) }; editor.beginGesture();
  }} onPointerMove={e => {
    const g = gesture.current; if (!g) return;
    let degrees = normalizeRotation(g.geometry.rotation + angle(e.clientX, e.clientY, g.center) - g.angle);
    if (held(SHORTCUTS.snapRotation, e)) degrees = normalizeRotation(Math.round(degrees / 15) * 15);
    editor.update(object.id, 'geometry', { rotation: degrees });
  }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><Icon name="rotate"/></button>;
}
const isContainer = (o: BoardObject) => CONTAINER_TYPES.includes(o.type);
/** Notes, shapes and text type anywhere on their body; a section types only in its title. */
export const canEditObjectTextAt = (o: BoardObject, target: EventTarget | null, mediaType?: string) => o.type === 'section' ? !!(target as HTMLElement | null)?.closest?.('.section-heading')
  : o.type === 'document' ? mediaType === MARKDOWN_TYPE && !(target as HTMLElement | null)?.closest?.('a, button, textarea') : hasEditableText(o);
/** A picture, from this browser's copy as soon as it has one. */
function ImageObject({ object, assetId, active, close }: { object: BoardObject; assetId: string; active: boolean; close: () => void }) {
  return <ImageBody object={object} url={useAssetUrls([assetId])} editor={useContext(EditorContext)} active={active} close={close}/>;
}
/** An HTML card, which runs once the host holds its file. */
function HtmlObject({ object, assetId, me }: { object: BoardObject; assetId: string; me: string }) {
  const boardId = useEditorValue(editor => editor.getSnapshot().board.id), ready = useEditorValue(editor => editor.hasSavedDocumentAsset(object));
  return <HtmlDocumentBody key={`${object.incarnation}:${assetId}`} object={object} assetId={assetId} boardId={boardId} me={me} ready={ready}/>;
}
/** A link card, which shows each of its pictures once the host holds it. */
function LinkObject({ object }: { object: BoardObject }) {
  const editor = useContext(EditorContext);
  const saved = useEditorValue(({ hasSavedAsset }) => previewFiles(object).filter(hasSavedAsset).join());
  return <LinkBody object={object} hasSavedAsset={id => saved.split(',').includes(id)} onResize={geometry => editor.update(object.id, 'geometry', geometry)}/>;
}
/** The badges of the agents working on an object, under the names and icons they have now. */
function WorkingBadges({ agents, ...place }: { agents: readonly string[]; selected: boolean; live: boolean; size: number }) {
  const participants = useEditorValue(editor => editor.getSnapshot().board.participants), actors = agents.flatMap(id => participants[id] ?? []);
  return actors.length > 0 && <AgentBadges actors={actors} {...place}/>;
}
/** Draws again only for new `data`, a selection or something it subscribes to, so whatever else it shows must come in one of those ways (see `CanvasCache`). */
const CanvasObject = memo(function CanvasObject({ data, selected }: NodeProps<ObjectNode>) {
  const [cropping, setCropping] = useState(false), measureAgain = useUpdateNodeInternals();
  const closeCrop = useCallback(() => setCropping(false), []), { commentCounts } = usePreferences();
  const editor = useContext(EditorContext), startTyping = useContext(TypingContext), openDiscussion = useContext(DiscussionContext), { object, editing, messages, review } = data, field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const corner = useCorner(object.id), working = useAgentsOn(object.id);
  useEffect(() => { const f = field.current; if (editing && f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, [editing]);
  // Cropping takes the connector handles away, so the canvas looks for them again when it ends.
  useEffect(() => cropping ? () => measureAgain(object.id) : undefined, [cropping, object.id]);
  const name = objectTypeName(object.type), kind = object.type === 'shape' ? shapeKind(object) : undefined, assetId = typeof object.content.assetId === 'string' ? object.content.assetId : '';
  // Until typing starts the text ignores the pointer, so pressing anywhere on the object moves it.
  const text = { ref: field, value: object.content.text, readOnly: !editing, tabIndex: editing ? 0 : -1, onBlur: (e: React.FocusEvent) => { if ((e.relatedTarget as HTMLElement | null)?.closest('[data-text-formatting-for]')?.getAttribute('data-text-formatting-for') !== object.id) startTyping(id => id === object.id ? null : id); },
    onKeyDown: (e: ReactKeyboardEvent) => { if (pressed(SHORTCUTS.stopTyping, e)) { e.stopPropagation(); field.current?.blur(); } },
    onChange: (e: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => editor.update(object.id, 'text', e.target.value) };
  const editable = editing ? 'is-editing nodrag nopan nowheel' : '';
  let body;
  if (object.type === 'image') body = <ImageObject object={object} assetId={assetId} active={cropping} close={closeCrop}/>;
  else if (object.type === 'document') body = data.mediaType === HTML_TYPE
    ? <HtmlObject object={object} assetId={assetId} me={data.me}/>
    : <DocumentBody object={object} url={assetUrl} editing={editing} editor={editor} upload={uploadAsset} onClose={() => startTyping(id => id === object.id ? null : id)}/>;
  else if (object.type === 'link') body = <LinkObject object={object}/>;
  else if (object.type === 'stroke') body = <StrokeBody object={object} overImage={data.overImage}/>;
  else if (object.type === 'sticker') body = <span className="sticker-glyph" style={{ fontSize: Math.min(object.geometry.width, object.geometry.height) * 0.8 }}>{object.content.text}</span>;
  else if (object.type === 'section') body = <div className="section-heading"><input {...text} className={`section-title ${editable}`} aria-label="Section title"/></div>;
  else if (kind === 'table') body = <TableBody object={object} editing={editing}/>;
  else if (object.type !== 'group') {
    // Typed addresses open on click until the text is being edited; the field keeps the text and sits under the links.
    const linked = !editing && findUrls(object.content.text).length > 0;
    body = <>{linked && <LinkedText text={object.content.text} className="object-text"/>}
      <textarea {...text} className={`object-text ${editable}${linked ? ' under-links' : ''}`} aria-label={`${name} text`}/></>;
  }
  const outlined = kind && kind !== 'table';
  // A link shows one box, saved or live, for its frame, handles and connectors alike.
  const box = object.type === 'link' ? linkBox(object, !!data.live) : object.geometry, rule = object.type === 'link' ? resizeRule(object, !!data.live) : undefined;
  const hasBackground = !outlined && object.type !== 'stroke';
  return <>
    <div className={`canvas-object ${object.type} ${selected ? 'is-selected' : ''}${editing ? ' is-typed' : ''}`} data-shape={kind} data-run={corner.run?.state} onDoubleClick={e => { if (object.type === 'image') { e.stopPropagation(); setCropping(true); } }} style={{ ...!data.live || object.geometry.rotation ? { transform: `rotate(${object.geometry.rotation}deg)` } : {}, color: boardPaint(object.style.color, 'ink', data.overImage), ...textProperties(object.style, object.type === 'text' ? object.geometry.height : undefined), ...hasBackground ? { background: fillPaint(object.style, data.overImage), borderColor: boardPaint(object.style.stroke, 'outline', data.overImage) } : {} }}>
      {outlined && <ShapeSvg kind={kind} {...object.geometry} className="shape-outline" fill={fillPaint(object.style, data.overImage)} stroke={boardPaint(object.style.stroke, 'outline', data.overImage)} strokeWidth={1.5}/>}
      {body}
      {data.pulseKey !== undefined && <span key={data.pulseKey} className="object-link-target" aria-hidden="true"/>}
      {corner.shown && !editing && !cropping && <ObjectCorner object={object} mediaType={data.mediaType} box={box} selected={selected} run={corner.run}/>}
      {selected && !cropping && <>{!isContainer(object) && <Rotate object={object} box={box}/>}{([-1, 1] as const).flatMap(sx => ([-1, 1] as const).map(sy => <Resize key={`${sx}:${sy}`} object={object} box={box} rule={rule} sx={sx} sy={sy}/>))}</>}
      {/* After the handles: at a live card's one level the later one is on top. */}
      {(messages > 0 || review) && <button className={`discussion-badge nodrag nopan${commentCounts ? '' : ' no-count'}`}
        aria-label={`Discussion, ${messages} ${messages === 1 ? 'message' : 'messages'}${review ? ', agent changes to review' : ''}`}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); if (review) openDiscussion(review.objectId, review.requestId); else openDiscussion(object.id); }}>
        <Icon name="discussion"/>{messages > 0 && commentCounts && messages}{review && <i className="review-dot" aria-hidden="true"/>}</button>}
      {working.length > 0 && !cropping && <WorkingBadges agents={working} selected={selected} live={!!data.live} size={Math.min(box.width, box.height)}/>}
    </div>
    {!cropping && handles.map(([id, position]) => <FlowHandle key={id} id={id} type="source" position={position} className="connector-handle"/>)}
  </>;
}, (before, after) => before.data === after.data && before.selected === after.selected);
export const nodeTypes = { boardObject: CanvasObject };
/** A table's cells: each takes text after a double-click on it, and Tab moves between them while typing. */
function TableBody({ object, editing }: { object: BoardObject; editing: boolean }) {
  const editor = useContext(EditorContext), startTyping = useContext(TypingContext), grid = useRef<HTMLDivElement>(null), [active, setActive] = useState<[number, number]>([0, 0]);
  const cells = readTable(object.content.text), editable = editing ? 'is-editing nodrag nopan nowheel' : '';
  useEffect(() => {
    const field = grid.current?.querySelector<HTMLTextAreaElement>(`[data-row="${active[0]}"][data-column="${active[1]}"] textarea`);
    if (editing && field && document.activeElement !== field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  }, [editing, active]);
  return <div ref={grid} className="table-grid" style={{ gridTemplateColumns: `repeat(${(cells[0]?.length ?? 0)}, minmax(0, 1fr))` }}
    onDoubleClick={e => { const cell = cellAt(e.target); if (cell) setActive(cell); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Element | null) && (e.relatedTarget as HTMLElement | null)?.closest('[data-text-formatting-for]')?.getAttribute('data-text-formatting-for') !== object.id) startTyping(id => id === object.id ? null : id); }}>
    {cells.map((row, r) => row.map((value, c) => <div key={`${r}:${c}`} className={`table-cell ${r === 0 ? 'is-header' : ''} ${r === cells.length - 1 ? 'is-last-row' : ''} ${c === row.length - 1 ? 'is-last-column' : ''}`} data-row={r} data-column={c}>
      <textarea value={value} readOnly={!editing} tabIndex={editing ? 0 : -1} className={`object-text ${editable}`} aria-label={`Row ${r + 1}, column ${c + 1}`} onFocus={() => setActive([r, c])}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}
        onChange={e => editor.update(object.id, 'text', writeTable(editTable(cells, { type: 'set', row: r, column: c, text: e.target.value })))}/>
    </div>))}
  </div>;
}
/** The table cell an event happened in, as [row, column]. */
export function cellAt(target: EventTarget | null): [number, number] | undefined {
  const cell = (target as HTMLElement | null)?.closest?.<HTMLElement>('[data-row]');
  return cell ? [Number(cell.dataset['row']), Number(cell.dataset['column'])] : undefined;
}
