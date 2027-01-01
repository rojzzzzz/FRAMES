import type { Board } from '../domain/board.ts';
import { updateSince } from '../domain/board-update.ts';
import { Body, sharedJson } from './send-body.ts';

/** Browsers that keep up hold one of the last few changes, so this many covers them without letting a caller fill the memory. */
const KEPT = 8;
const updates = new WeakMap<object, Map<string, Body>>();

/**
 * The JSON to send someone whose history ends at `mark`, made and compressed once for all who hold that change and dropped with
 * the board. Only for a board that is never changed in place, such as what `ProjectStore.peek` returns.
 */
export function boardAnswer(board: Readonly<Board>, mark: string): Body {
  const made = updates.get(board) ?? new Map<string, Body>();
  const known = made.get(mark);
  if (known) return known;
  const update = updateSince(board, mark);
  if (update === board) return sharedJson(board);
  if (made.size >= KEPT) made.clear();
  const body = new Body(JSON.stringify(update));
  updates.set(board, made.set(mark, body));
  return body;
}
