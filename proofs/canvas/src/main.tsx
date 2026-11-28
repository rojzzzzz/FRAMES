import { useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, Controls, MarkerType, addEdge, reconnectEdge, type ReactFlowInstance } from '@xyflow/react';
import { Context, nodeTypes } from './objects';
import { changeNodes, changeEdges, editData, parseBoard, serializeBoard, type Board, type BoardNode, type BoardEdge } from './document';
import '@xyflow/react/dist/style.css';
import './style.css';

function App({ initial }: { initial: Board }) {
  const [board, setBoard] = useState(initial);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const flow = useRef<ReactFlowInstance<BoardNode, BoardEdge>>(null);
  const edit = (id: string, patch: Record<string, unknown>) => setBoard(b => editData(b, id, patch));
  function save() {
    const url = URL.createObjectURL(new Blob([serializeBoard(board)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'canvas-proof.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function open(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    try { const next = parseBoard(await file.text()); setBoard(next); void flow.current?.setViewport(next.viewport); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open board.'); }
  }
  function add(type: 'note' | 'shape') {
    const position = flow.current?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) ?? { x: 0, y: 0 };
    setBoard(b => ({ ...b, nodes: [...b.nodes, { id: crypto.randomUUID(), type, position, style: { width: 220, height: 160 }, data: { title: type === 'note' ? 'Note' : 'Shape', text: '' } }] }));
  }
  return <Context.Provider value={{ board, edit }}><main>
    <header><strong>FRAMES</strong><nav aria-label="Board"><button onClick={() => add('note')}>Note</button><button onClick={() => add('shape')}>Shape</button><span className="divider"/><button onClick={() => flow.current?.fitView({ padding: '8%' })}>Fit</button><button onClick={() => fileInput.current?.click()}>Open</button><button className="primary" onClick={save}>Save</button></nav></header>
    <input hidden type="file" accept=".json,application/json" aria-label="Open board" ref={fileInput} onChange={open}/>
    {error && <div role="alert">{error}<button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
    <ReactFlow<BoardNode, BoardEdge> nodes={board.nodes} edges={board.edges} nodeTypes={nodeTypes}
      onInit={instance => { flow.current = instance; }} defaultViewport={board.viewport}
      onNodesChange={changes => {
        const apply = () => setBoard(b => changeNodes(b, changes));
        // Observer measurements must not trigger a second layout in the same
        // ResizeObserver delivery. User geometry changes remain synchronous.
        if ([...changes].every(c => c.type === 'dimensions' && !c.setAttributes && c.resizing === undefined)) requestAnimationFrame(apply);
        else apply();
      }}
      onEdgesChange={changes => setBoard(b => changeEdges(b, changes))}
      onConnect={connection => setBoard(b => ({ ...b, edges: addEdge({ ...connection, markerEnd: { type: MarkerType.ArrowClosed } }, b.edges) }))}
      onReconnect={(edge, connection) => setBoard(b => ({ ...b, edges: reconnectEdge(edge, connection, b.edges) }))}
      onMoveEnd={(_, viewport) => setBoard(b => ({ ...b, viewport }))}
      edgesReconnectable fitView fitViewOptions={{ padding: '8%' }} minZoom={0.2} maxZoom={2}>
      <Background color="#d4d6d0" gap={24}/><Controls showInteractive={false} showFitView={false}/>
    </ReactFlow>
  </main></Context.Provider>;
}
if (new URLSearchParams(location.search).has('shared')) {
  void import('./shared').then(({ SharedApp }) => createRoot(document.getElementById('root')!).render(<SharedApp/>));
} else {
  fetch('./fixtures/board.json').then(r => { if (!r.ok) throw new Error('Could not load fixture.'); return r.text(); })
    .then(source => createRoot(document.getElementById('root')!).render(<App initial={parseBoard(source)}/>))
    .catch(error => { document.getElementById('root')!.textContent = String(error); });
}
