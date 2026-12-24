import { useSyncExternalStore } from 'react';

/** The people removed from the member list, as the board poll's `X-Frames-Past` header last named them. */
let header: string | null = null, past: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

/** Takes the header from a board response; a missing one means nobody is removed. */
export function announcePast(value: string | null): void {
  if (value === header) return;
  header = value;
  let ids: unknown;
  try { ids = value ? JSON.parse(decodeURIComponent(value)) : []; } catch { ids = []; }
  past = new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  for (const listener of listeners) listener();
}

export const usePastIds = () => useSyncExternalStore(subscribe, () => past);
