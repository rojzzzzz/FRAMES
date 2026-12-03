import { useState } from 'react';
import { hasTaskChanges, objectName, referencedObject, taskUndoOf, type Board } from '../domain/board';
import { boardFieldNames } from './conflict-review';

export type UndoTask = (taskId: string) => Promise<void>;

export function TaskUndoControl({ board, taskId, onUndo }: { board: Board; taskId: string; onUndo: UndoTask }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const outcome = taskUndoOf(board, taskId);
  if (outcome) return <div className="task-undo">
    <p role="status">{outcome.unresolved.length ? 'Partially undone' : 'Board changes undone'}</p>
    {outcome.unresolved.length > 0 && <ul aria-label="Preserved changes">{outcome.unresolved.map(({ id, field }) => {
      const object = field === 'order' ? undefined : referencedObject(board, id);
      const connector = board.connections.find(c => c.id === id);
      const endpoints = connector && [connector.ends.source.objectId, connector.ends.target.objectId].map(key => {
        const target = referencedObject(board, key);
        return target ? objectName(board, target) : key;
      }).join(' → ');
      const name = object ? objectName(board, object) : connector?.label || endpoints || id;
      return <li key={id + '/' + field}>{field === 'order' ? 'Layer order' : `${name} · ${boardFieldNames[field] ?? (field === 'connection' ? 'Connector' : 'Object')}`}</li>;
    })}</ul>}
  </div>;
  return <div className="task-undo">
    <button type="button" disabled={busy} onClick={async () => {
      setError(''); setBusy(true);
      try { await onUndo(taskId); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not undo board changes.'); }
      finally { setBusy(false); }
    }}>Undo board changes</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function standaloneTasks(board: Board) {
  const messages = new Set(board.discussions.flatMap(d => d.messages.map(m => m.id)));
  const tasks = new Map<string, string>();
  for (const entry of board.history) {
    if (entry.taskId && !messages.has(entry.taskId) && hasTaskChanges(entry)) {
      tasks.set(entry.taskId, board.participants[entry.actorId].name);
    }
  }
  return [...tasks].reverse();
}

export function AgentTaskList({ board, tasks, onClose, onUndo }: {
  board: Board; tasks: [string, string][]; onClose: () => void; onUndo: UndoTask;
}) {
  return <aside className="discussion-panel" aria-label="Agent tasks" onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
  }}>
    <header className="discussion-header">
      <h2>Agent tasks</h2>
      <button type="button" className="icon-button" aria-label="Close agent tasks" onClick={onClose}>×</button>
    </header>
    <ul className="discussion-messages">{tasks.map(([taskId, agent]) => <li key={taskId}>
      <article><header><strong>{agent}</strong></header><p>{taskId}</p>
        <TaskUndoControl board={board} taskId={taskId} onUndo={onUndo}/>
      </article>
    </li>)}</ul>
  </aside>;
}
