import { useSyncExternalStore } from 'react';

/** The links open live in this browser. It is never saved: the board only learns of a live card when someone resizes it. */
let open: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setLinkLive(objectId: string, live: boolean) {
  if (open.has(objectId) === live) return;
  const next = new Set(open);
  if (live) next.add(objectId); else next.delete(objectId);
  open = next;
  listeners.forEach(listener => listener());
}
/** The ids of the links open live here; a new set whenever one opens or closes. */
export function useLiveLinks(): ReadonlySet<string> { return useSyncExternalStore(subscribe, () => open); }
