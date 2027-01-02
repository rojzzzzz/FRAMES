import { useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from './icon';

let publicUrl: string | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
/** Takes `X-Frames-Public` from a board answer, or null while the host cannot be reached: sharing stays disabled until it can. */
export function announcePublic(value: string | null): void {
  const next = value ?? undefined;
  if (next === publicUrl) return;
  publicUrl = next;
  for (const listener of listeners) listener();
}

/** The board's public link while the Host shares it, and copying it. */
export function useShareLink(onError: (message: string) => void) {
  const url = useSyncExternalStore(subscribe, () => publicUrl);
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 2000);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('copied');
    } catch {
      setFeedback('failed');
      onError('Could not copy the link. Allow clipboard access and try Share again.');
    }
  }
  return { url, feedback, copy };
}

export function ShareButton({ onError }: { onError: (message: string) => void }) {
  const { url, feedback, copy } = useShareLink(onError);
  return <button className="bar-share" aria-label="Share" disabled={!url} aria-disabled={!url} onClick={() => void copy()}>
    <Icon name="link"/><span className={feedback === 'copied' ? 'share-copied' : undefined} aria-live="polite">{feedback === 'copied' ? 'Copied' : 'Share'}</span>
  </button>;
}
