import { useRef, useState } from 'react';
import { objectName, referencedObject, type Board, type Resolution } from '../domain/board';
import { compare, standaloneTextReviews, taskConflicts, type ConflictView, type Part } from './agent-conflicts';

export type Resolve = (taskId: string, conflict: ConflictView, choice: Resolution['choice']) => Promise<void>;
const fieldNames: Record<string, string> = {
  name: 'Name', text: 'Text', geometry: 'Size and position', style: 'Style', shape: 'Shape', parent: 'Section', assetId: 'File', images: 'Images', crop: 'Crop',
  label: 'Label', ends: 'Ends', object: 'Removal', connector: 'Removal', order: 'Layer order',
};
const keyOf = (c: ConflictView) => `${c.revision}:${c.id}:${c.field}`;
const check = <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10"/></svg>;

function Marked({ parts, mark }: { parts: Part[]; mark: 'del' | 'ins' }) {
  const Mark = mark;
  return <>{parts.map((part, i) => part.changed ? <Mark key={i}>{part.text}</Mark> : part.text)}</>;
}

/** Decisions on proposed and applied agent changes in a discussion. */
export function ConflictReview({ board, onResolve, onReveal, ...origin }: {
  board: Board; onResolve: Resolve; onReveal: (objectId: string) => void;
} & ({ taskId: string; agentName: string } | { objectId: string })) {
  const conflicts = 'taskId' in origin ? taskConflicts(board, origin.taskId) : standaloneTextReviews(board, origin.objectId);
  // The revision each comparison was first shown at; a newer one means the field changed again while it was open.
  const seen = useRef(new Map<string, number>());
  const [side, setSide] = useState<Record<string, 'current' | 'agent'>>({});
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!conflicts.length) return null;
  const who = (id: string) => board.participants[id]?.name ?? 'Someone';
  const nameOf = (c: ConflictView) => {
    const object = referencedObject(board, c.id);
    const connector = board.connections.find(connection => connection.id === c.id);
    if (connector) return connector.label || 'Connector';
    return object ? objectName(board, object) : c.field === 'order' ? 'Board' : 'Removed object';
  };
  async function decide(c: ConflictView, choice: Resolution['choice']) {
    const key = keyOf(c);
    seen.current.set(key, c.against); setBusy(key); setErrors(({ [key]: _, ...rest }) => rest);
    const entry = board.history[c.revision - 1];
    try { await onResolve(entry.taskId ?? entry.id, c, choice); }
    catch (cause) { setErrors(current => ({ ...current, [key]: cause instanceof Error ? cause.message : 'Could not save the decision.' })); }
    finally { setBusy(undefined); }
  }
  const cards = <div className="conflicts">
    {conflicts.map(c => {
      const key = keyOf(c), name = nameOf(c);
      if (c.decision) return <p key={key} className="conflict-decided">{check}<span><strong>{name}</strong> {c.decision.choice === 'keep' ? c.applied ? 'kept' : 'kept current' : c.decision.choice === 'restore' ? 'restored' : 'applied'} by {who(c.decision.by)}</span></p>;
      if (!seen.current.has(key)) seen.current.set(key, c.against);
      const again = !c.applied && (seen.current.get(key) !== c.against || /changed again/i.test(errors[key] ?? ''));
      const shown = side[key] ?? 'agent';
      const { current, proposed } = c.applied ? compare(c.field, c.applied.before, c.applied.after) : compare(c.field, c.current, c.proposed);
      const agentName = 'agentName' in origin ? origin.agentName : who(board.history[c.revision - 1].actorId);
      const awaitingComparison = again && shown !== 'current';
      const object = board.objects.find(o => o.id === c.id), fill = typeof object?.style.fill === 'string' ? object.style.fill : undefined;
      return <section key={key} className={`conflict ${shown}`} aria-label={`${name}, ${fieldNames[c.field] ?? c.field}`}
        data-message-id={'objectId' in origin ? board.history[c.revision - 1].id : undefined}
        tabIndex={'objectId' in origin ? -1 : undefined}>
        <header>
          {c.objectId ? <button type="button" className="conflict-object" onClick={() => onReveal(c.objectId!)}>
            <i className="conflict-swatch" style={fill ? { background: fill } : undefined}/><span>{name}</span>
          </button> : <span className="conflict-object">{name}</span>}
          {again || (c.applied && !c.applicable) ? <span className="conflict-again">Changed again</span> :
            'objectId' in origin ? <span className="conflict-field">{agentName}</span> :
            !c.applied && <span className="conflict-field">{fieldNames[c.field] ?? c.field}</span>}
        </header>
        <div className={`conflict-toggle ${shown}`} role="group" aria-label="Compare">
          <button type="button" aria-pressed={shown === 'current'} onClick={() => setSide(s => ({ ...s, [key]: 'current' }))}>{c.applied ? 'Before' : 'Current'}</button>
          <button type="button" aria-pressed={shown === 'agent'} onClick={() => setSide(s => ({ ...s, [key]: 'agent' }))}>{c.applied ? 'After' : agentName}</button>
        </div>
        <p className={`conflict-value ${['geometry', 'style', 'order', 'ends'].includes(c.field) ? 'mono' : ''}`} aria-live="polite">
          {shown === 'current' ? <Marked parts={current} mark="del"/> : <Marked parts={proposed} mark="ins"/>}
        </p>
        {errors[key] && !again && <p className="conflict-error" role="alert">{errors[key]}</p>}
        <footer>
          <button type="button" disabled={!!busy || awaitingComparison} onClick={() => void decide(c, 'keep')}>{c.applied ? 'Keep' : 'Keep current'}</button>
          {c.applied ? <button type="button" disabled={!!busy || !c.applicable} onClick={() => void decide(c, 'restore')}>Restore</button> :
            c.applicable && <button type="button" className="conflict-apply" disabled={!!busy || awaitingComparison} onClick={() => void decide(c, 'apply')}>Apply change</button>}
        </footer>
      </section>;
    })}
  </div>;
  return 'objectId' in origin ? <li>{cards}</li> : cards;
}
