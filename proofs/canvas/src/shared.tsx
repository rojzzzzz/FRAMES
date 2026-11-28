import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ReactFlow, Background, Controls, type NodeChangeset, type ReactFlowInstance } from '@xyflow/react';
import { Context, nodeTypes } from './objects';
import { field, key, previewBoard, propose, versionAt, type Actor, type Entry, type Proposal, type Snapshot } from './collaboration';
import type { BoardNode, BoardEdge } from './document';
import './shared.css';

type Room = { generation: string; state: Snapshot; participants: Actor[]; entry?: Entry };
function participant(): Actor {
  const name = new URLSearchParams(location.search).get('actor');
  let id = sessionStorage.getItem('frames-proof-participant');
  if (!id) { id = crypto.randomUUID(); sessionStorage.setItem('frames-proof-participant', id); }
  return { id, name: name || `Participant ${id.slice(0, 4)}`, kind: 'human' };
}
export function SharedApp() {
  const [actor] = useState(participant);
  const [room, setRoom] = useState<Room | null>(null);
  const authority = useRef<Room | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [, redraw] = useState(0);
  const [working, setWorking] = useState(false);
  const pending = useRef(new Map<string, Proposal>());
  const transient = useRef(new Map<string, Partial<BoardNode>>());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const flow = useRef<ReactFlowInstance<BoardNode, BoardEdge>>(null);
  const input = useRef<HTMLInputElement>(null);
  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  function accept(incoming: Room, allowNewGeneration = false) {
    const previous = authority.current;
    if (previous && previous.generation !== incoming.generation) {
      if (!allowNewGeneration) return;
      pending.current.clear(); transient.current.clear();
    } else if (previous && incoming.state.revision < previous.state.revision) return;
    authority.current = incoming; setRoom(incoming);
  }
  useEffect(() => {
    const events = new EventSource(`/api/events?id=${encodeURIComponent(actor.id)}&name=${encodeURIComponent(actor.name)}`);
    events.onmessage = event => {
      try { accept(JSON.parse(event.data), true); setConnected(true); }
      catch (cause) { report(cause); }
    };
    events.onerror = () => setConnected(false);
    return () => events.close();
  }, [actor]);
  async function request(path: string, body: Record<string, unknown> = {}): Promise<Room> {
    const current = authority.current;
    if (!current) throw new Error('The shared board is not connected.');
    const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generation: current.generation, actor, id: crypto.randomUUID(), ...body }) });
    const result = await response.json();
    if (!response.ok) {
      if (result.state) accept(result, true);
      throw new Error(result.error ?? 'The change could not be confirmed.');
    }
    accept(result, path === 'open'); return result;
  }
  function draft(target: Proposal['target'], value: unknown) {
    if (!authority.current) return;
    const k = key(target), previous = pending.current.get(k);
    const p = previous ? { ...previous, after: { exists: true, value } } : propose(authority.current.state, target, { exists: true, value });
    pending.current.set(k, p);
  }
  function flush(): Promise<void> {
    const run = async () => {
      const batch = [...pending.current.values()];
      if (!batch.length) return;
      const result = await request('edit', { proposals: batch });
      for (const sent of batch) {
        const k = key(sent.target), latest = pending.current.get(k);
        if (latest === sent) pending.current.delete(k);
        else if (latest && authority.current?.generation === result.generation &&
                 result.entry?.changes.some(c => key(c.target) === k) &&
                 versionAt(authority.current.state, sent.target) === result.entry.revision) {
          // Only continue a draft across our own acknowledged write. Never
          // rebase across somebody else's edit or a reopened board.
          pending.current.set(k, propose(authority.current.state, sent.target, latest.after));
        }
      }
      redraw(n => n + 1);
    };
    const next = chain.current.then(run, run); chain.current = next.catch(() => {}); return next;
  }
  const commit = () => { void flush().catch(report); };
  async function action(path: string, taskId?: string) {
    setWorking(true);
    try { await flush(); await request(path, { taskId }); setError(''); }
    catch (cause) { report(cause); }
    finally { setWorking(false); }
  }
  async function save() {
    try {
      await flush();
      const response = await fetch('/api/export');
      if (!response.ok) throw new Error('The shared board could not be saved.');
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a'); a.href = url; a.download = 'collaboration-proof.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { report(cause); }
  }
  async function open(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    setWorking(true);
    try {
      await flush(); const current = authority.current!;
      await request('open', { generation: current.generation, expectedRevision: current.state.revision, snapshot: JSON.parse(await file.text()) });
      setError('');
    } catch (cause) { report(cause); }
    finally { setWorking(false); }
  }
  if (!room) return <main><header><strong>FRAMES</strong><span role="status">Connecting</span></header></main>;
  const board = previewBoard(room.state, [...pending.current.values()]);
  board.nodes = board.nodes.map(n => ({ ...n, ...transient.current.get(n.id) }));
  function nodesChanged(changes: NodeChangeset<BoardNode>) {
    let shouldCommit = false, measuredOnly = true;
    for (const c of changes) {
      const previous = transient.current.get(c.id) ?? {};
      if (c.type === 'select') transient.current.set(c.id, { ...previous, selected: c.selected });
      else if (c.type === 'dimensions') {
        if (c.dimensions) transient.current.set(c.id, { ...previous, measured: c.dimensions, resizing: c.resizing });
        if (c.setAttributes && c.dimensions) {
          draft(field(c.id, 'width'), c.dimensions.width); draft(field(c.id, 'height'), c.dimensions.height);
        }
        if (c.resizing === false) shouldCommit = true;
      } else if (c.type === 'position') {
        if (c.position) draft(field(c.id, 'position'), c.position);
        shouldCommit ||= c.dragging === false;
      }
      measuredOnly &&= c.type === 'dimensions' && !c.setAttributes && c.resizing === undefined;
    }
    if (measuredOnly) requestAnimationFrame(() => redraw(n => n + 1)); else redraw(n => n + 1);
    if (shouldCommit) commit();
  }
  const active = room.state.tasks.findLast(t => t.status === 'running');
  const undoable = room.state.tasks.findLast(t => !t.undoEntry);
  const conflicts = room.state.history.flatMap(e => e.conflicts.map(c => ({ ...c, actor: e.actor, kind: e.kind })));
  const blocked = !connected || working;
  return <Context.Provider value={{ board, disabled: !connected, commit, edit: (id, patch) => {
    for (const [name, value] of Object.entries(patch)) draft(field(id, 'data', name), value);
    redraw(n => n + 1);
  } }}><main>
    <header><strong>FRAMES</strong><nav aria-label="Shared board">
      <span className="presence" role="status">{connected ? room.participants.map(p => p.name).join(' · ') : 'Disconnected'}</span>
      <button disabled={blocked} onClick={() => void action('task')}>Run agent</button>
      <button disabled={blocked || !active} onClick={() => void action('release', active?.id)}>Apply delayed changes</button>
      <button disabled={blocked || !undoable} onClick={() => void action('undo', undoable?.id)}>Undo task</button>
      <span className="divider"/><button onClick={() => void flow.current?.fitView({ padding: '8%' })}>Fit</button>
      <button disabled={blocked} onClick={() => input.current?.click()}>Open</button><button className="primary" disabled={blocked} onClick={() => void save()}>Save</button>
    </nav></header>
    <input hidden ref={input} type="file" accept=".json,application/json" aria-label="Open shared board" onChange={open}/>
    {error && <div role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
    <div className="shared-workspace">
      <ReactFlow<BoardNode, BoardEdge> nodes={board.nodes} edges={board.edges} nodeTypes={nodeTypes} onNodesChange={nodesChanged}
        onInit={instance => { flow.current = instance; }} nodesDraggable={connected} nodesConnectable={false} edgesReconnectable={false}
        deleteKeyCode={null} fitView fitViewOptions={{ padding: '8%' }} minZoom={0.2} maxZoom={2}>
        <Background color="#d4d6d0" gap={24}/><Controls showInteractive={false} showFitView={false}/>
      </ReactFlow>
      <aside aria-label="Collaboration history">
        <h2>Tasks</h2>
        {room.state.tasks.map(t => <section key={t.id} className="task" data-task-id={t.id}>
          <strong>{t.label}</strong><span className={`task-status ${t.status}`}>{({ running: 'Running', complete: 'Complete', undone: 'Undone', partial: 'Partially undone' })[t.status]}</span>
        </section>)}
        <h2>Unresolved changes</h2>
        <ol className="conflicts">{conflicts.map(c => <li key={c.id}>
          <strong>{String(room.state.board.nodes.find(n => n.id === c.target.id)?.data.title ?? c.target.id)} · {({ text: 'Text', title: 'Title', position: 'Position', width: 'Width', height: 'Height' })[c.target.path.at(-1) ?? '' as string] ?? 'Object'}</strong>
          <p>{c.reason}</p>
          <dl><dt>Kept</dt><dd>{c.current.exists ? typeof c.current.value === 'string' ? c.current.value : JSON.stringify(c.current.value) : 'Absent'}</dd>
            <dt>{c.kind === 'undo' ? 'Undo requested' : 'Proposed'}</dt><dd>{c.proposed.exists ? typeof c.proposed.value === 'string' ? c.proposed.value : JSON.stringify(c.proposed.value) : 'Remove object'}</dd></dl>
        </li>)}</ol>
        <details open><summary>History ({room.state.history.length})</summary><ol className="history">{[...room.state.history].reverse().map(e => <li key={e.id}>
          <strong>{e.actor.name}</strong> · {({ edit: 'Edited', task: 'Started task', release: 'Applied delayed changes', undo: 'Undid task' })[e.kind]}
          <span>{e.changes.length} applied{e.conflicts.length ? ` · ${e.conflicts.length} unresolved` : ''}</span>
        </li>)}</ol></details>
      </aside>
    </div>
  </main></Context.Provider>;
}
