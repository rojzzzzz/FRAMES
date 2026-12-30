import { boardFetch } from './host-access';
import { useEffect, useSyncExternalStore } from 'react';
import type { DebateView, Side } from '../domain/debate';

/** The debates on the board as the host last told this page, or undefined until it has. They are host state, kept apart from the board, and every browser sees them change. */
let debates: readonly DebateView[] | undefined;
let signature: string | undefined;
const listeners = new Set<() => void>();
const publish = (next: readonly DebateView[]) => { debates = next; for (const listener of [...listeners]) listener(); };

async function refresh() {
  try {
    const response = await boardFetch('/api/debates', { cache: 'no-store' });
    if (response.ok) publish(((await response.json()) as { debates: DebateView[] }).debates);
  } catch { /* The next change of the host's signature asks again. */ }
}

/** Called with the `X-Frames-Debates` signature of every answer to the board poll: a different one means a debate changed or an agent did something new. */
export function announceDebates(header: string | null) {
  if (!header || header === signature) return;
  signature = header;
  void refresh();
}

export function useDebates(): readonly DebateView[] | undefined {
  useEffect(() => { if (debates === undefined) void refresh(); }, []);
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => debates);
}

/** Votes, ends the vote, or stops a debate. The host decides who may; a refusal comes back as words to show. */
export async function actOnDebate(boardId: string, id: string, action: 'vote' | 'end' | 'stop', side?: Side): Promise<string | undefined> {
  try {
    const response = await boardFetch(`/api/debates/${encodeURIComponent(id)}/${action}`, { method: 'POST', headers: { 'X-Frames-Board': boardId, 'Content-Type': 'application/json' },
      body: JSON.stringify(side === undefined ? {} : { side }), signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      const refusal = await response.json().catch(() => ({})) as { error?: string };
      void refresh();
      return refusal.error ?? 'That did not work. Try again.';
    }
    const view = await response.json() as DebateView;
    publish((debates ?? []).map(item => item.id === view.id ? view : item));
  } catch { return 'That did not work. Try again.'; }
  return undefined;
}
