/** Tells the HTML cards running in this page when the host says something they share has changed. */
let latest: string | undefined;
const watchers = new Set<() => void>();

/** Called with the `X-Frames-Shared` version of every answer to the board poll. */
export function announceShared(version: string | null) {
  if (!version || version === latest) return;
  latest = version;
  for (const watcher of [...watchers]) watcher();
}

export function onSharedChange(watcher: () => void) {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}
