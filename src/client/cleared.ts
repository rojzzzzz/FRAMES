import { useEffect, useRef, useState } from 'react';

/** The messages this browser cleared from its own view, kept by the host and shared with this browser's other tabs. */
export function useCleared(boardId: string, saved: string[]) {
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set(saved));
  const tabs = useRef<BroadcastChannel>(null);
  useEffect(() => {
    const channel = tabs.current = new BroadcastChannel(`frames-cleared-${boardId}`);
    channel.onmessage = e => setCleared(new Set(e.data as string[]));
    return () => channel.close();
  }, [boardId]);
  async function clear(ids: string[]) {
    const response = await fetch('/api/cleared', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId }, body: JSON.stringify(ids), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Not cleared.');
    const all = await response.json() as string[];
    setCleared(new Set(all));
    tabs.current?.postMessage(all);
  }
  return [cleared, clear] as const;
}
