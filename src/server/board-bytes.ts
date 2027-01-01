import type { Board, HistoryEntry } from '../domain/board.ts';

/** How `serializeBoard` opens and closes a board whose only field is a history of one entry. */
const OPEN = '{\n  "history": [\n'.length, CLOSE = '\n  ]\n}'.length;
/** An empty history at the root of a board file. A line break inside a string is escaped, so no text on the board can look like it. */
const EMPTY_HISTORY = '\n  "history": []';

/**
 * The bytes of `serializeBoard(board)`, for one board saved over and over. History is most of a long-lived board's file and its
 * entries never change, so each entry is turned into bytes once and kept. Everything else is written out again every time.
 */
export class BoardBytes {
  /** The entries `bytes` holds, in order, and where each one ends. */
  private entries: readonly HistoryEntry[] = [];
  private ends: number[] = [];
  private bytes = Buffer.alloc(0);

  /** The file in pieces. They are read only and hold until the next call. */
  of(board: Board): Buffer[] {
    const text = JSON.stringify({ ...board, history: [] }, null, 2) + '\n';
    if (!board.history.length) return [Buffer.from(text)];
    this.keep(board.history);
    const at = text.indexOf(EMPTY_HISTORY) + EMPTY_HISTORY.length - 1;
    // Every kept entry starts with the comma that parts it from the one before, which the first has no use for.
    return [Buffer.from(text.slice(0, at)), this.bytes.subarray(1, this.ends.at(-1)), Buffer.from('\n  ' + text.slice(at))];
  }

  /** Makes `bytes` hold exactly `history`, reusing the entries it starts with: a save that failed leaves one that is not in it. */
  private keep(history: readonly HistoryEntry[]): void {
    let same = 0;
    while (same < history.length && same < this.entries.length && history[same] === this.entries[same]) same++;
    // Forgotten before they are overwritten, so an entry that fails here cannot leave the two out of step.
    this.entries = history.slice(0, same);
    this.ends.length = same;
    let end = this.ends.at(-1) ?? 0;
    for (const entry of history.slice(same)) {
      const text = ',\n' + JSON.stringify({ history: [entry] }, null, 2).slice(OPEN, -CLOSE), size = Buffer.byteLength(text);
      if (end + size > this.bytes.length) {
        const larger = Buffer.allocUnsafeSlow(Math.ceil((end + size) * 1.25));
        this.bytes.copy(larger, 0, 0, end);
        this.bytes = larger;
      }
      this.bytes.write(text, end);
      this.ends.push(end += size);
    }
    this.entries = history;
  }
}
