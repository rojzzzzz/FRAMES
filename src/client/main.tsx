import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, Controls, useReactFlow, useViewport, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import { clone, OBJECT_SIZE_LIMITS, parseBoard, type BoardObject, type Geometry } from '../domain/board';
import { Editor } from './editor';
import { bounds, normalizeRotation, resizeGeometry } from './geometry';
import '@xyflow/react/dist/style.css';
import './style.css';

type ObjectNode = Node<{ object: BoardObject }, 'boardObject'>;
const Editing = createContext<Editor>(null!);
const names: Record<string, string> = { note: 'Note', text: 'Text', shape: 'Shape' };
function Icon({ name }: { name: 'note' | 'text' | 'shape' | 'fit' | 'close' | 'delete' | 'forward' | 'backward' | 'rotate' | 'grip' }) {
  const paths = {
    note: <><path d="M5 3h10l4 4v14H5z"/><path d="M15 3v5h4M8 12h8M8 16h5"/></>,
    text: <><path d="M4 4h16M12 4v16M8 20h8M4 4v4M20 4v4"/></>,
    shape: <rect x="4" y="4" width="16" height="16" rx="3"/>,
    fit: <><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    delete: <><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></>,
    forward: <><path d="m12 3 6 4-6 4-6-4zM4 12l8 5 8-5M4 17l8 5 8-5"/></>,
    backward: <><path d="m12 13 6 4-6 4-6-4zM4 7l8 5 8-5M4 2l8 5 8-5"/></>,
    rotate: <><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></>,
    grip: <><path d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"/></>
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
    const g = object.geometry, center = flow.flowToScreenPosition({ x: g.x + g.width / 2, y: g.y + g.height / 2 });
    gesture.current = { geometry: clone(g), center, angle: angle(e.clientX, e.clientY, center) }; editor.beginGesture();
  }} onPointerMove={e => {
    const g = gesture.current; if (!g) return;
    let degrees = normalizeRotation(g.geometry.rotation + angle(e.clientX, e.clientY, g.center) - g.angle);
    if (e.shiftKey) degrees = normalizeRotation(Math.round(degrees / 15) * 15);
    editor.update(object.id, 'geometry', { rotation: degrees });
  }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><Icon name="rotate"/></button>;
}
function CanvasObject({ data, selected }: NodeProps<ObjectNode>) {
  const editor = useContext(Editing), object = data.object, text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (selected && !object.content.text) text.current?.focus(); }, []);
  return <div className={`canvas-object ${object.type} ${selected ? 'is-selected' : ''}`} style={{ transform: `rotate(${object.geometry.rotation}deg)`, background: object.style.fill, color: object.style.color, borderColor: object.style.stroke }}>
    <div className="object-grip" title={`Move ${names[object.type] ?? 'object'}`}><Icon name="grip"/></div>
    <textarea ref={text} className="object-text nodrag nopan nowheel" aria-label={`${names[object.type] ?? 'Object'} text`} value={object.content.text}
      onChange={e => editor.update(object.id, 'text', e.target.value)}/>
    {selected && <><Rotate object={object}/>{([-1, 1] as const).flatMap(sx => ([-1, 1] as const).map(sy => <Resize key={`${sx}:${sy}`} object={object} sx={sx} sy={sy}/>))}</>}
  </div>;
}
const nodeTypes = { boardObject: CanvasObject };
function NumberField({ label, value, onChange, min, max, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
  const [draft, setDraft] = useState(String(Math.round(value * 100) / 100));
  useEffect(() => { setDraft(String(Math.round(value * 100) / 100)); }, [value]);
  return <label>{label}<input type="number" value={draft} min={min} max={max} step={step} onChange={e => {
    setDraft(e.target.value); const n = Number(e.target.value);
    if (e.target.value && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n);
  }} onBlur={() => setDraft(String(Math.round(value * 100) / 100))}/></label>;
}
function App({ editor }: { editor: Editor }) {
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot), { board, connected, status } = state;
  const [selected, select] = useState<string | null>(null);
  const flow = useRef<ReactFlowInstance<ObjectNode>>(null);
  const object = board.objects.find(o => o.id === selected);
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
  function add(type: 'note' | 'text' | 'shape') {
    const point = flow.current?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) ?? { x: 200, y: 200 };
    const id = crypto.randomUUID(), offset = board.objects.length % 5 * 22, now = new Date().toISOString();
    const next: BoardObject = { id, type, content: { text: '' }, geometry: { x: point.x - 120 + offset, y: point.y - 90 + offset, width: 240, height: type === 'text' ? 120 : 180, rotation: 0 },
      style: { fill: type === 'note' ? '#f6e8a6' : type === 'shape' ? '#e2eee6' : 'transparent', stroke: type === 'shape' ? '#8ba593' : 'transparent', color: '#26382f' },
      incarnation: 0, revision: 0, versions: { text: 0, geometry: 0, style: 0 }, provenance: { createdBy: board.ownerId, createdAt: now, updatedBy: board.ownerId, updatedAt: now } };
    editor.add(next); select(id);
  }
  function fit() { if (board.objects.length) void flow.current?.fitBounds(bounds(board.objects), { padding: '14%', duration: 180 }); }
  const nodes: ObjectNode[] = board.objects.map(o => ({ id: o.id, type: 'boardObject', data: { object: o }, position: { x: o.geometry.x, y: o.geometry.y }, width: o.geometry.width, height: o.geometry.height,
    selected: o.id === selected, zIndex: board.order.indexOf(o.id), dragHandle: '.object-grip', ariaLabel: `${names[o.type] ?? 'Object'} ${o.content.text.slice(0, 70)}` }));
  return <Editing.Provider value={editor}><main>
    <header className="app-header"><strong className="wordmark">FRAMES</strong><h1 title={board.title}>{board.title}</h1><div className="save-actions">
      <span role="status" data-state={connected ? status : 'disconnected'}>{connected ? ({ saved: 'Saved', unsaved: 'Unsaved', saving: 'Saving…', error: 'Not saved' })[status] : 'Disconnected'}</span>
      <button className="primary" disabled={!connected || state.conflict || status === 'saved' || status === 'saving'} onClick={() => void editor.save()}>Save</button>
    </div></header>
    {state.error && connected && <div className="save-error" role="alert"><span>{state.error}</span><button onClick={() => state.conflict ? location.reload() : void editor.save()}>{state.conflict ? 'Reload saved board' : 'Retry'}</button></div>}
    <section className="board-surface" aria-label="Board canvas">
      <ReactFlow<ObjectNode> nodes={nodes} edges={[]} nodeTypes={nodeTypes} zIndexMode="manual" onInit={instance => { flow.current = instance; if (board.objects.length) requestAnimationFrame(fit); }}
        nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} minZoom={0.15} maxZoom={2.5}
        onNodeDragStart={() => editor.beginGesture()} onNodeDragStop={() => editor.endGesture()} onPaneClick={() => select(null)}
        onNodesChange={changes => {
          let nextSelected = selected;
          for (const c of changes) {
            if (c.type === 'select') { if (c.selected) nextSelected = c.id; else if (c.id === nextSelected) nextSelected = null; }
            else if (c.type === 'position' && c.position) editor.update(c.id, 'geometry', { x: c.position.x, y: c.position.y });
          }
          if (nextSelected !== selected) select(nextSelected);
        }}>
        <Background color="#d5dbd2" gap={24}/><Controls showInteractive={false} showFitView={false}/>
      </ReactFlow>
      <nav className="creation-tools" aria-label="Create objects">{(['note', 'text', 'shape'] as const).map(type => <button key={type} onClick={() => add(type)}><Icon name={type}/>{names[type]}</button>)}<span className="separator"/><button aria-label="Fit board" title="Fit board" onClick={fit}><Icon name="fit"/></button></nav>
      {object && <aside className="properties" aria-label="Object properties">
        <div className="properties-heading"><strong>{names[object.type] ?? 'Object'}</strong><button className="icon-button" aria-label="Close properties" onClick={() => select(null)}><Icon name="close"/></button></div>
        <div className="geometry-fields">
          <NumberField label="X" value={object.geometry.x} min={-1e7} max={1e7} onChange={x => editor.update(object.id, 'geometry', { x })}/>
          <NumberField label="Y" value={object.geometry.y} min={-1e7} max={1e7} onChange={y => editor.update(object.id, 'geometry', { y })}/>
          <NumberField label="Width" value={object.geometry.width} {...OBJECT_SIZE_LIMITS.width} onChange={width => editor.update(object.id, 'geometry', { width })}/>
          <NumberField label="Height" value={object.geometry.height} {...OBJECT_SIZE_LIMITS.height} onChange={height => editor.update(object.id, 'geometry', { height })}/>
          <NumberField label="Rotation" value={object.geometry.rotation} step={15} min={0} max={359.99} onChange={rotation => editor.update(object.id, 'geometry', { rotation: normalizeRotation(rotation) })}/>
          {object.type !== 'text' && <label>Fill<select aria-label="Fill" value={object.style.fill} onChange={e => editor.update(object.id, 'style', { fill: e.target.value })}>
            <option value="#f6e8a6">Yellow</option><option value="#e2eee6">Green</option><option value="#ffffff">White</option><option value="#f5dcd6">Rose</option><option value="#dce8f5">Blue</option>
          </select></label>}
        </div>
        {object.revision > 0 && <div className="object-attribution">
          <time dateTime={object.provenance.createdAt} title={new Date(object.provenance.createdAt).toLocaleString()}>
            Created by {board.participants[object.provenance.createdBy].name}
          </time>
          {(object.provenance.updatedBy !== object.provenance.createdBy || object.provenance.updatedAt !== object.provenance.createdAt) && <time dateTime={object.provenance.updatedAt} title={new Date(object.provenance.updatedAt).toLocaleString()}>
            Edited by {board.participants[object.provenance.updatedBy].name}
          </time>}
        </div>}
        <div className="layer-tools"><button aria-label="Send backward" disabled={board.order[0] === object.id} onClick={() => editor.layer(object.id, -1)}><Icon name="backward"/>Backward</button><button aria-label="Bring forward" disabled={board.order.at(-1) === object.id} onClick={() => editor.layer(object.id, 1)}><Icon name="forward"/>Forward</button></div>
        <button className="delete-object" onClick={() => { editor.remove(object.id); select(null); }}><Icon name="delete"/>Delete</button>
      </aside>}
    </section>
  </main></Editing.Provider>;
}
const root = createRoot(document.getElementById('root')!);
root.render(<main><header className="app-header"><strong className="wordmark">FRAMES</strong><span role="status">Opening…</span></header></main>);
fetch('/api/board').then(async response => { if (!response.ok) throw new Error('Could not open the board. Check that the FRAMES host is running, then retry.'); return parseBoard(await response.text()); })
  .then(board => root.render(<App editor={new Editor(board)}/>))
  .catch(error => root.render(<main><header className="app-header"><strong className="wordmark">FRAMES</strong></header><div className="save-error" role="alert">{String(error.message)}<button onClick={() => location.reload()}>Retry</button></div></main>));
