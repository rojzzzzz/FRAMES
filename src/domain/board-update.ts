import { checkBoard } from './board-file.ts';
import type { Board, HistoryEntry } from './board-model.ts';
import { isRecord } from './validation.ts';

/** A board as sent to someone who already has its first `historyAfter` changes: `history` holds only the later ones. */
type BoardUpdate = Board & { historyAfter: number };

// The time tells apart two changes a caller saved under the same ID, one of them on a board since restored.
const markOf = ({ revision, timestamp, id }: HistoryEntry) => `${revision} ${timestamp} ${id}`;
/** Names the last change `board` has, so a host can tell whether its own history continues from there. */
export function historyMark(board: Board): string {
  const last = board.history.at(-1);
  return last ? markOf(last) : '';
}

/** What to send someone whose history ends at `mark`: the changes after it, or the whole board when this history does not hold that change. */
export function updateSince(board: Board, mark: string): Board | BoardUpdate {
  const historyAfter = parseInt(mark, 10), last = board.history[historyAfter - 1];
  if (!last || markOf(last) !== mark) return board;
  return { ...board, history: board.history.slice(historyAfter), historyAfter };
}

/**
 * The whole board from a host's answer, taking the changes it left out from `held`, which must be a saved board without a draft.
 * Undefined when they do not belong together, so the caller needs the whole board.
 */
export function joinUpdate(source: string, held: Board): Board | undefined {
  const sent: unknown = JSON.parse(source);
  if (!isRecord(sent) || !Object.hasOwn(sent, 'historyAfter')) return checkBoard(sent);
  const { historyAfter, ...board } = sent;
  if (historyAfter !== held.revision || board['id'] !== held.id) return undefined;
  // Folding a browser into the Host rewrites who made the earlier changes, and removes that participant.
  const participants = board['participants'];
  if (isRecord(participants) && Object.keys(held.participants).some(id => !Object.hasOwn(participants, id))) return undefined;
  if (!Array.isArray(board['history'])) return undefined;
  // An edited file may have changed the earlier entries too. The whole board then says whether the host's is valid.
  try { return checkBoard({ ...board, history: [...held.history, ...board['history']] }); } catch { return undefined; }
}
