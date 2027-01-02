import type { Board, HistoryEntry } from '../domain/board.ts';

/** How `serializeBoard` opens and closes a board whose only field is a history of one entry. */
const OPEN = '{\n  "history": [\n'.length, CLOSE = '\n  ]\n}'.length;
/** Lists at the root of a board whose records are replaced, never changed, once the board is frozen. */
const RECORD_LISTS = ['objects', 'connections', 'discussions', 'folders'] as const;
/** What parts the records of a list in the file: they sit four spaces in. */
const BETWEEN = Buffer.from(',\n'), NEWLINE = Buffer.from('\n'), CLOSING = Buffer.from('\n  ');
/** An empty list at the root of a board file. A line break inside a string is escaped, so no text on the board can look like it. */
const empty = (key: string) => `\n  "${key}": []`;

/**
 * The bytes of `serializeBoard(board)`, for one board saved over and over. A save changes a few records and adds a history
 * entry, so the text of every frozen record is kept and only what changed is turned into text again. History is most of a
 * long-lived board's file and its entries never change, so they are kept in one piece as they are appended.
 */
export class BoardBytes {
  /** The entries `bytes` holds, in order, and where each one ends. */
  private entries: readonly HistoryEntry[] = [];
  private ends: number[] = [];
  private bytes = Buffer.alloc(0);
  /** The text of each frozen record as it sits in a list of the file. */
  private records = new WeakMap<object, Buffer>();

  /** The file in pieces. They are read only and hold until the next call. */
  of(board: Board): Buffer[] {
    const lists = RECORD_LISTS.filter(key => Array.isArray(board[key]) && board[key].length);
    const text = JSON.stringify({ ...board, history: [], ...Object.fromEntries(lists.map(key => [key, []])) }, null, 2) + '\n';
    // Where each list and the history go, in the order they appear in the file.
    const places = [...lists.map(key => ({ key, at: text.indexOf(empty(key)) + empty(key).length - 1 })),
      ...board.history.length ? [{ key: 'history' as const, at: text.indexOf(empty('history')) + empty('history').length - 1 }] : []]
      .sort((a, b) => a.at - b.at);
    const pieces: Buffer[] = [];
    let from = 0, head: Buffer[] = [];
    const flush = () => { if (head.length) pieces.push(Buffer.concat(head)); head = []; };
    for (const { key, at } of places) {
      head.push(Buffer.from(text.slice(from, at)));
      if (key === 'history') {
        this.keep(board.history);
        flush();
        // Every kept entry starts with the comma that parts it from the one before, which the first has no use for.
        pieces.push(this.bytes.subarray(1, this.ends.at(-1)));
      } else {
        head.push(NEWLINE);
        const records = board[key] as readonly unknown[];
        // By index, as JSON does: a hole is written as null.
        for (let index = 0; index < records.length; index++) { if (index) head.push(BETWEEN); head.push(this.record(records[index])); }
      }
      head.push(CLOSING);
      from = at;
    }
    head.push(Buffer.from(text.slice(from)));
    flush();
    return pieces;
  }

  /** A record's text four spaces in, kept while the record is frozen and so cannot change. */
  private record(record: unknown): Buffer {
    const frozen = typeof record === 'object' && record !== null && Object.isFrozen(record);
    const known = frozen ? this.records.get(record) : undefined;
    if (known) return known;
    const bytes = Buffer.from('    ' + ((JSON.stringify(record, null, 2) as string | undefined) ?? 'null').replaceAll('\n', '\n    '));
    if (frozen) this.records.set(record, bytes);
    return bytes;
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
