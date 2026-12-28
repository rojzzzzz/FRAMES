import { useSyncExternalStore } from 'react';

/** A list of participant IDs one header of the board poll carries, kept in the host's order. */
function pollIds() {
  let header: string | null = null, ids: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
  return {
    /** Takes the header from a board response; a missing one means nobody. */
    announce(value: string | null): void {
      if (value === header) return;
      header = value;
      let listed: unknown;
      try { listed = value ? JSON.parse(decodeURIComponent(value)) : []; } catch { listed = []; }
      ids = new Set(Array.isArray(listed) ? listed.filter((id): id is string => typeof id === 'string') : []);
      for (const listener of listeners) listener();
    },
    use: () => useSyncExternalStore(subscribe, () => ids),
  };
}

/** The people removed from the member list (`X-Frames-Past`). */
export const { announce: announcePast, use: usePastIds } = pollIds();
/** The people who have the board open now, latest arrival first (`X-Frames-Online`). */
export const { announce: announceOnline, use: useOnlineIds } = pollIds();
