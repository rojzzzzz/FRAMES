import type { Box, PostKind, Side } from './debate.ts';

/** The frame of a debate section, in board units. Columns, header and footer are fixed; everything between them is fitted to the text. */
export const FRAME = {
  columnWidth: 300, gutter: 36, padding: 28,
  /** Room at the top of each column for the agent's icon, its side and what it is doing. */
  header: 76,
  /** Room at the bottom for the votes, the bar and the buttons. */
  footer: 214,
  gap: 20, indent: 24, textSize: 16, lineHeight: 1.45, notePadding: 18, textPadding: 12,
  tableSize: 15, tableLine: 1.35, tablePadding: 6,
  sticker: 64, chip: 34, fair: 18,
} as const;
export const SECTION_WIDTH = 2 * FRAME.padding + 2 * FRAME.columnWidth + FRAME.gutter;

/** The advance of the printable ASCII characters (space to ~) in hundredths of an em, measured in Segoe UI, the board's font, regular and bold. */
const REGULAR = [
  27,28,39,59,54,82,80,23,30,30,42,68,22,40,22,39,54,54,54,54,54,54,54,54,
  54,54,22,22,68,68,68,45,96,65,57,62,70,51,49,69,71,27,36,58,47,90,75,75,
  56,75,60,53,52,69,62,93,59,55,57,30,38,30,68,42,27,51,59,46,59,52,31,59,
  57,24,24,50,24,86,57,59,59,59,35,42,34,57,48,72,46,48,45,30,24,30,68,
];
const BOLD = [
  28,33,49,59,58,87,85,29,37,37,46,71,27,40,27,44,58,58,58,58,58,58,58,58,
  58,58,27,27,71,71,71,44,95,70,64,62,74,53,52,71,77,32,45,65,51,96,79,76,
  61,76,65,56,59,72,67,100,66,61,61,37,44,37,71,42,31,54,62,48,62,54,38,62,
  60,28,28,56,28,92,60,61,62,62,40,44,39,60,54,80,55,54,48,37,33,37,71,
];
/** How wide a character is, in ems. Other fonts are a little wider or narrower, so `CAUTION` keeps a line from being fitted too tight. */
function glyph(char: string, bold: boolean): number {
  const code = char.codePointAt(0)!;
  if (code >= 0x20 && code < 0x7f) return (bold ? BOLD : REGULAR)[code - 0x20]! / 100;
  if (code >= 0x1100) return code >= 0x1f000 ? 1.3 : 1.05;
  if (char === '’' || char === '‘') return bold ? 0.25 : 0.23;
  if (char === '“' || char === '”') return 0.4;
  if (char === '–') return 0.5;
  if (char === '—') return 1;
  if (char === '…') return 0.75;
  if (/\s/.test(char)) return 0.27;
  if (/\p{Lu}/u.test(char)) return 0.68;
  if (/\p{N}/u.test(char)) return 0.58;
  if (/\p{L}/u.test(char)) return code > 0x24f ? 0.75 : bold ? 0.58 : 0.54;
  return 0.65;
}
const CAUTION = 1.02;
/** How many lines `text` takes in a box with `width` pixels of room for text, breaking at spaces and after hyphens and, for a word wider than a line, anywhere. */
function linesOf(text: string, width: number, size: number, bold = false): number {
  let lines = 0;
  for (const line of text.replace(/\t/g, '    ').split(/\r\n|[\n\r\u2028\u2029]/u)) {
    lines++;
    let used = 0;
    for (const word of line.match(/\s+|[^\s\-–—]+[-–—]*|[-–—]+/gu) ?? []) {
      const length = [...word].reduce((sum, char) => sum + glyph(char, bold) * size * CAUTION, 0);
      // A space at the end of a line hangs outside it.
      if (/^\s/.test(word)) { used += length; continue; }
      if (used && used + length > width) { lines++; used = 0; }
      if (length > width) {
        // A word that fills lines on its own breaks wherever the line ends.
        for (const char of word) {
          const advance = glyph(char, bold) * size * CAUTION;
          if (used + advance > width) { lines++; used = 0; }
          used += advance;
        }
      } else used += length;
    }
  }
  return lines;
}

/** The height of a note that holds `text` at the debate's text size, in a note `width` wide: its text and the padding of the board's notes. */
export function noteHeight(text: string, width: number, size: number = FRAME.textSize): number {
  const room = width - 2 * FRAME.notePadding;
  return Math.ceil(linesOf(text.trim(), room, size) * size * FRAME.lineHeight + 2 * FRAME.notePadding);
}

/** The height of a text box: the board gives it less room at the sides than a note, an outline of 1 px, and the padding of a box that is tall enough for its lines. */
export function textBoxHeight(text: string, width: number, size: number, bold = false): number {
  const room = width - 2 - 2 * FRAME.textPadding;
  return Math.ceil(linesOf(text.trim(), room, size, bold) * size * FRAME.lineHeight + 2 * FRAME.notePadding) + 2;
}

/** The height of a table: every row is as tall as the tallest cell in the table, as the board draws it. */
export function tableHeight(rows: string[][], width: number): number {
  const columns = Math.max(1, rows[0]?.length ?? 1), room = width / columns - 2 * 8 - 2;
  const lines = Math.max(1, ...rows.flat().map(cell => linesOf(cell, room, FRAME.tableSize)));
  return Math.ceil(rows.length * (lines * FRAME.tableSize * FRAME.tableLine + 2 * FRAME.tablePadding + 1)) + 2;
}

export type LayoutItem = {
  id: string; kind: PostKind; column: Side;
  /** The item this one answers, when it is a reply. */
  to?: string | undefined;
  width: number; height: number;
  /** How far in from the column's left edge it sits. */
  indent: number;
  /** Room kept above it for a sticker, and below it for a source or a fair point. */
  above: number; below: number;
};

/**
 * Stacks both columns from the top, in the order things were posted, with each reply directly under the note it answers.
 * An object a person moved is `pinned`: it keeps its place and takes no part in the stack. The result is the box of every other item,
 * relative to the section, and the section's height.
 */
export function stack(items: readonly LayoutItem[], pinned: ReadonlySet<string>): { boxes: Record<string, Box>; height: number } {
  const boxes: Record<string, Box> = {};
  let bottom: number = FRAME.header;
  for (const column of [0, 1] as const) {
    const own = items.filter(entry => entry.column === column && entry.kind !== 'sticker' && !pinned.has(entry.id));
    const ids = new Set(own.map(entry => entry.id));
    const ordered: LayoutItem[] = [];
    const place = (entry: LayoutItem) => { ordered.push(entry); for (const reply of own) if (reply.kind === 'reply' && reply.to === entry.id) place(reply); };
    for (const entry of own) if (entry.kind !== 'reply') place(entry);
    // A reply whose target is gone has nothing to sit under: it goes last.
    for (const entry of own) if (entry.kind === 'reply' && !ids.has(entry.to ?? '')) place(entry);
    const left = FRAME.padding + column * (FRAME.columnWidth + FRAME.gutter);
    let y: number = FRAME.header;
    for (const entry of ordered) {
      y += entry.above;
      boxes[entry.id] = { x: left + entry.indent, y, width: entry.width, height: entry.height };
      y += entry.height + entry.below + FRAME.gap;
    }
    bottom = Math.max(bottom, y - FRAME.gap);
  }
  return { boxes, height: bottom + FRAME.footer };
}

/** A sticker sits on the top right corner of its note, standing partly above it. */
export const stickerBox = (target: Box): Box => ({ x: target.x + target.width - FRAME.sticker + 14, y: target.y - 26, width: FRAME.sticker, height: FRAME.sticker });
