import type { Board, ChangeRequest } from '../domain/board';

/** Statuses where the host refused the content itself, so resending the same request can never work. */
export const rejectedStatuses = new Set([400, 413, 415]);

type SaveHeld = { kind: 'save'; request: ChangeRequest; sent: Board };
type ReverseHeld = { kind: 'reverse'; request: ChangeRequest; sent: Board; direction: 'undo' | 'redo'; previousRevision: number };
/** A request sent whose outcome is unknown. It is resent with the same receipt id so the host never applies it twice. */
export type Held = SaveHeld | ReverseHeld;
type Quiet = { kind: 'idle'; held?: Held | undefined } | { kind: 'conflict' } | { kind: 'stale' };

/**
 * What the Editor is doing about the host, as one state.
 * - idle: nothing in flight; `held` is an unconfirmed request waiting to be resent.
 * - saving: the save loop is running; `held` is the request in flight or awaiting an answer; `resume` asks for another save after a reconnect.
 * - reversing: an undo or redo is in flight.
 * - joining, deciding: a join or an agent decision is in flight; `before` is what to return to unless it succeeds.
 * - conflict: the host has newer changes than the draft; nothing saves until the board is reloaded or a join succeeds.
 * - stale: the host refused an undo or redo as out of date; the next board from the host clears it.
 */
export type Sync =
  | Quiet
  | { kind: 'saving'; held?: SaveHeld | undefined; resume: boolean }
  | { kind: 'reversing'; held: ReverseHeld }
  | { kind: 'joining' | 'deciding'; before: Quiet };

export type SyncEvent =
  | { type: 'edited' | 'received' | 'reconnected' | 'save-begin' | 'save-confirmed' | 'save-conflict' | 'save-end' | 'reverse-begin' | 'reverse-done' | 'reverse-conflict' | 'join-begin' | 'join-done' | 'join-failed' | 'decide-begin' | 'decide-done' | 'decide-conflict' | 'decide-failed' }
  | { type: 'hold-reverse'; held: ReverseHeld }
  | { type: 'save-send'; held: SaveHeld }
  | { type: 'save-failed' | 'reverse-failed'; status?: number | undefined };

export const initialSync: Sync = { kind: 'idle' };

/** The one pure step: an event happens in a state. An event that cannot happen there changes nothing. */
export function transition(s: Sync, e: SyncEvent): Sync {
  switch (e.type) {
    case 'edited': case 'received': return s.kind === 'stale' ? initialSync : s;
    case 'hold-reverse': return s.kind === 'idle' || s.kind === 'stale' ? { kind: 'idle', held: e.held } : s;
    case 'save-begin':
      if (s.kind === 'stale') return { kind: 'saving', resume: false };
      return s.kind === 'idle' && (!s.held || s.held.kind === 'save') ? { kind: 'saving', held: s.held, resume: false } : s;
    case 'save-send': return s.kind === 'saving' ? { ...s, held: e.held } : s;
    case 'save-confirmed': return s.kind === 'saving' ? { kind: 'saving', resume: s.resume } : s;
    case 'save-conflict': return s.kind === 'saving' ? { kind: 'conflict' } : s;
    case 'save-failed':
      if (s.kind !== 'saving') return s;
      if (e.status === 409) return { kind: 'conflict' };
      return e.status !== undefined && rejectedStatuses.has(e.status) ? { kind: 'saving', resume: s.resume } : s;
    case 'save-end': return s.kind === 'saving' ? { kind: 'idle', held: s.held } : s;
    case 'reconnected': return s.kind === 'saving' ? { ...s, resume: true } : s;
    case 'reverse-begin': return s.kind === 'idle' && s.held?.kind === 'reverse' ? { kind: 'reversing', held: s.held } : s;
    case 'reverse-done': return s.kind === 'reversing' ? initialSync : s;
    case 'reverse-conflict': return s.kind === 'reversing' ? { kind: 'conflict' } : s;
    case 'reverse-failed':
      if (s.kind !== 'reversing') return s;
      if (e.status === 409) return { kind: 'stale' };
      return e.status !== undefined && e.status >= 400 && e.status < 500 ? initialSync : { kind: 'idle', held: s.held };
    case 'join-begin': return s.kind === 'idle' || s.kind === 'conflict' || s.kind === 'stale' ? { kind: 'joining', before: s } : s;
    case 'join-done': return s.kind === 'joining' ? { kind: 'idle', held: s.before.kind === 'idle' ? s.before.held : undefined } : s;
    case 'decide-begin': return s.kind === 'idle' || s.kind === 'conflict' || s.kind === 'stale' ? { kind: 'deciding', before: s } : s;
    case 'decide-conflict': return s.kind === 'deciding' ? { kind: 'conflict' } : s;
    case 'join-failed': return s.kind === 'joining' ? s.before : s;
    case 'decide-done': case 'decide-failed': return s.kind === 'deciding' ? s.before : s;
  }
}

/** The unconfirmed request waiting to be resent or answered, if any. */
export function heldOf(s: Sync): Held | undefined {
  return s.kind === 'idle' || s.kind === 'saving' || s.kind === 'reversing' ? s.held : s.kind === 'joining' || s.kind === 'deciding' ? heldOf(s.before) : undefined;
}
/** Whether the draft is blocked by newer changes on the host. */
export const inConflict = (s: Sync): boolean => s.kind === 'conflict' || ((s.kind === 'joining' || s.kind === 'deciding') && inConflict(s.before));
/** Whether a save or a join is in flight, so a second one waits for it. */
export const isBusy = (s: Sync) => s.kind === 'saving' || s.kind === 'joining';
/** Whether nothing is in flight, so a board from the host can replace the base. */
export const isQuiet = (s: Sync) => s.kind === 'idle' || s.kind === 'stale';
