import { useState } from 'react';

const key = 'frames.closed-folders';
type Saved = Record<string, string[]>;

function read(): Saved {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every(id => typeof id === 'string')));
  } catch { return {}; }
}

/**
 * Which folders of a board this browser shows closed. Opening and closing a folder is each person's own choice,
 * so it lives here and never in the board; folders start open.
 */
export function useClosedFolders(boardId: string, existing: readonly string[]) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(read()[boardId]));
  function change(next: Set<string>) {
    setClosed(next);
    try { localStorage.setItem(key, JSON.stringify({ ...read(), [boardId]: [...next].filter(id => existing.includes(id)) })); } catch { /* The choice lasts until the page reloads. */ }
  }
  return {
    isOpen: (id: string) => !closed.has(id),
    setOpen(id: string, open: boolean) {
      if (open === !closed.has(id)) return;
      const next = new Set(closed);
      if (open) next.delete(id); else next.add(id);
      change(next);
    },
  };
}
