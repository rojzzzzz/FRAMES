import { useEffect, useState } from 'react';
import { Icon } from './icon';

/** The board's public link while the Host shares it, and copying it. */
export function useShareLink(onError: (message: string) => void) {
  const [url, setUrl] = useState<string>();
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      let next: string | undefined;
      try {
        const response = await fetch('/api/host', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
        if (response.ok) {
          const host = await response.json();
          if (typeof host.publicUrl === 'string') next = host.publicUrl;
        }
      } catch { /* Sharing stays disabled until the host is reachable again. */ }
      if (controller.signal.aborted) return;
      setUrl(next);
      timer = setTimeout(() => { void refresh(); }, 1500);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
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
