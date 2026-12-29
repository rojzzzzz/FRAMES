import { boardFetch } from './host-access';
import { useEffect, useRef, useState } from 'react';

/**
 * The messages this browser marked for itself — cleared from view, or read from the bell — kept by the host and shared
 * with this browser's other tabs.
 */
export function useMessageMarks(endpoint: '/api/cleared' | '/api/read-mentions', boardId: string, saved: string[]) {
  const [marked, setMarked] = useState<ReadonlySet<string>>(() => new Set(saved));
  const tabs = useRef<BroadcastChannel>(null);
  // Marks are only ever added, so merging keeps them all when answers arrive out of order.
  const merge = (ids: string[]) => setMarked(current => new Set([...current, ...ids]));
  useEffect(() => {
    const channel = tabs.current = new BroadcastChannel(`frames-${endpoint}-${boardId}`);
    channel.onmessage = e => merge(e.data as string[]);
    return () => channel.close();
  }, [endpoint, boardId]);
  async function mark(ids: string[]) {
    const response = await boardFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId }, body: JSON.stringify(ids), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Not marked.');
    const all = await response.json() as string[];
    merge(all);
    tabs.current?.postMessage(all);
  }
  return [marked, mark] as const;
}
