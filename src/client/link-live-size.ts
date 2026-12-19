export interface LiveSize { width: number; height: number }
type Memory = Pick<Storage, 'getItem' | 'setItem'>;

/** The live card opens 500 wide; the embed area under its 40 tall bar is 236 tall. */
export const LIVE_DEFAULT: LiveSize = { width: 500, height: 236 };
const LIMITS = { minWidth: 320, maxWidth: 1600, minHeight: 160, maxHeight: 1200 };

export function clampLiveSize({ width, height }: LiveSize): LiveSize {
  return { width: Math.round(Math.min(LIMITS.maxWidth, Math.max(LIMITS.minWidth, width))), height: Math.round(Math.min(LIMITS.maxHeight, Math.max(LIMITS.minHeight, height))) };
}
const key = (boardId: string, objectId: string) => `frames-live-size:${boardId}:${objectId}`;

/** The size this browser last gave the card. Live state belongs to the viewer, so it never reaches the board. */
export function readLiveSize(storage: Memory, boardId: string, objectId: string, fallback = LIVE_DEFAULT): LiveSize {
  try {
    const saved: unknown = JSON.parse(storage.getItem(key(boardId, objectId)) ?? 'null');
    const { width, height } = (saved && typeof saved === 'object' ? saved : {}) as Partial<LiveSize>;
    return typeof width === 'number' && typeof height === 'number' && Number.isFinite(width) && Number.isFinite(height) ? clampLiveSize({ width, height }) : fallback;
  } catch { return fallback; }
}
export function writeLiveSize(storage: Memory, boardId: string, objectId: string, size: LiveSize) {
  try { storage.setItem(key(boardId, objectId), JSON.stringify(clampLiveSize(size))); } catch { /* a full or blocked store only forgets the size */ }
}

/** This browser's local storage, reached only inside the reads and writes above, which cope when the browser blocks it. */
export const browserStorage: Memory = { getItem: k => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) };
