import workerUrl from './host-session-worker.ts?sharedworker&url';
import { exchangeHostLink } from './host-link';
import { HOST_LINK_NEEDED } from '../domain/host-identity';

const atLocalAddress = typeof location !== 'undefined' && location.hostname === '127.0.0.1';
const hostFragment = /^#host=([A-Za-z0-9_-]{43})$/;
let credential: string | undefined;
let boardOpen = false;

/** The page shows its board, which a later host link must not reload. */
export function keepBoardOpen() { boardOpen = true; }

function takeHostLink() {
  const fromTerminal = location.hash.match(hostFragment)?.[1];
  if (fromTerminal) history.replaceState(history.state, '', location.pathname + location.search);
  return fromTerminal;
}

async function openHostSession() {
  const fromTerminal = takeHostLink();
  try {
    // Keep the credential in browser memory across reloads without writing it into the profile.
    const options: WorkerOptions & { extendedLifetime: boolean } = { type: 'module', extendedLifetime: true };
    const worker = new SharedWorker(workerUrl, options);
    const updates = new BroadcastChannel('frames-host-session');
    updates.onmessage = (event: MessageEvent<string>) => { credential = event.data; };
    let working = true;
    window.addEventListener('hashchange', () => {
      if (!hostFragment.test(location.hash)) return;
      // An open board keeps its editor state while the link refreshes the credential; any other page starts over with it.
      if (boardOpen && working) worker.port.postMessage(takeHostLink());
      else location.reload();
    });
    await new Promise<void>(resolve => {
      // Longer than the worker's own wait on the host, so a busy PC is not taken for a missing worker.
      const timer = setTimeout(() => finish(undefined), 15_000);
      const finish = (value: string | undefined) => { credential = value; clearTimeout(timer); resolve(); };
      worker.addEventListener('error', () => { working = false; void trade(fromTerminal).then(finish); }, { once: true });
      worker.port.onmessage = (event: MessageEvent<string | undefined>) => finish(event.data);
      worker.port.postMessage(fromTerminal);
    });
  } catch {
    // Without a shared worker the credential lives in this page only, so a reload needs a new link.
    credential = await trade(fromTerminal);
    window.addEventListener('hashchange', () => { if (hostFragment.test(location.hash)) location.reload(); });
  }
}

const trade = async (code: string | undefined) => code ? exchangeHostLink(code) : undefined;

const hostSession = atLocalAddress && window === window.top && location.pathname === '/' ? openHostSession() : undefined;

export function boardFetch(path: string, options?: RequestInit) {
  if (!hostSession || !path.startsWith('/api/')) return fetch(path, options);
  return hostSession.then(() => {
    if (!credential) return fetch(path, options);
    const headers = new Headers(options?.headers);
    headers.set('X-Frames-Host', credential);
    return fetch(path, { ...options, headers, redirect: 'error' });
  });
}

/** A link or frame navigation cannot send the host header with its request. */
export async function boardNavigation(path: string): Promise<string> {
  await hostSession;
  if (!credential) return path;
  const response = await boardFetch(path + '?open');
  if (!response.ok) throw new Error('The host could not open this link.');
  return (await response.json() as { url: string }).url;
}

export const accessRequired = atLocalAddress ? HOST_LINK_NEEDED : 'Enable cookies to open this board.';

