/** The `X-Frames-Agents` header of the last board answer, undefined before the first. */
let last: string | null | undefined;
const listeners = new Set<() => void>();

/**
 * Takes `X-Frames-Agents` from each board answer. It changes whenever an agent run starts, moves on or ends, so whoever
 * shows more about runs asks the host again only then.
 */
export function heardAgents(header: string | null): void {
  if (header === last) return;
  last = header;
  for (const listener of listeners) listener();
}

/** Calls `listener` each time what the board answer says about agents changes. Returns how to stop. */
export function onAgentsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
