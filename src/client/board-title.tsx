import { useRef, useState } from 'react';
import { MAX_BOARD_TITLE_LENGTH } from '../domain/board';

export function BoardTitle({ title, version, onSave }: { title: string; version: number; onSave: (title: string, version: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const startedAt = useRef(version);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() { setDraft(null); requestAnimationFrame(() => trigger.current?.focus()); }
  return <h1 className="board-title" title={title} aria-label={title}>
    {draft === null ? <button ref={trigger} type="button" aria-label={`Rename board: ${title}`} onClick={() => { startedAt.current = version; setDraft(title); }}>{title}</button>
      : <input aria-label="Board name" value={draft} maxLength={MAX_BOARD_TITLE_LENGTH} autoFocus
        onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)}
        onBlur={() => setDraft(null)} onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { event.preventDefault(); close(); }
          if (event.key === 'Enter') {
            event.preventDefault();
            const value = draft.trim();
            if (value) { onSave(value, startedAt.current); close(); }
          }
        }}/>}
  </h1>;
}
