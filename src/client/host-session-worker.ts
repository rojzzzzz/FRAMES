let saved: string | undefined;
const updates = new BroadcastChannel('frames-host-session');

self.addEventListener('connect', event => {
  const port = (event as MessageEvent).ports[0];
  if (!port) return;
  port.onmessage = (event: MessageEvent<unknown>) => {
    const candidate = event.data;
    if (typeof candidate !== 'string') {
      port.postMessage(saved);
      return;
    }
    // Accept a new link only after the current host confirms it. A page that opens an invalid link cannot replace a good session.
    void fetch('/api/me', { headers: { 'X-Frames-Host': candidate }, redirect: 'error' })
      .then(async response => {
        if (response.ok && (await response.json() as { host?: boolean }).host && saved !== candidate) {
          saved = candidate;
          updates.postMessage(saved);
        }
      })
      .catch(() => { /* Keep the last confirmed credential. */ })
      .then(() => port.postMessage(saved));
  };
});
