import { useState } from 'react';
import { MAX_NAME_LENGTH, nameProblem, type Board } from '../domain/board';

/** The name others see for this browser's participant; click it to change it. */
export function NameField({ board, me, onRename, onProblem }: { board: Board; me: string; onRename: (name: string) => void; onProblem: (problem: string) => void }) {
  const current = board.participants[me]?.name ?? '', [draft, setDraft] = useState<string | null>(null);
  function commit(value: string) {
    const name = value.trim();
    if (name === current) { setDraft(null); return; }
    const problem = nameProblem(board, me, name);
    if (problem) { onProblem(problem); return; }
    onProblem(''); onRename(name); setDraft(null);
  }
  if (draft === null) return <button className="your-name" aria-label={`Your name: ${current || 'You'}`} onClick={() => setDraft(current)}>{current || 'You'}</button>;
  return <input className="your-name" aria-label="Your name" autoFocus value={draft} maxLength={MAX_NAME_LENGTH} aria-invalid={!!nameProblem(board, me, draft.trim())}
    onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(draft); }
      if (e.key === 'Escape') { e.preventDefault(); onProblem(''); setDraft(null); }
    }}
    onBlur={() => { const problem = nameProblem(board, me, draft.trim()); if (problem && draft.trim() !== current) { onProblem(problem); setDraft(null); } else commit(draft); }}/>;
}
