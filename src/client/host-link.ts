/** Trades the one-time code of a host link for this start's host credential; undefined when the host does not accept the code. */
export async function exchangeHostLink(code: string): Promise<string | undefined> {
  try {
    const response = await fetch('/api/host-session', { method: 'POST', headers: { 'X-Frames-Link': code }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (response.ok) return (await response.json() as { credential: string }).credential;
  } catch { /* The host did not answer; the page says how to get another link. */ }
  return undefined;
}
