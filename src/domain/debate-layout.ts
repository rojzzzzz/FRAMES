import type { Box, PostKind, Side } from './debate.ts';

/** The frame of a debate section, in board units. Columns, header and footer are fixed; everything between them is fitted to the text. */
export const FRAME = {
  columnWidth: 300, gutter: 36, padding: 28,
  /** Room at the top of each column for the agent's icon, its side and what it is doing. */
  header: 76,
  /** Room at the bottom for the votes, the bar and the buttons. */
  footer: 214,
  gap: 20, indent: 24, textSize: 16, lineHeight: 1.45, notePadding: 18,
  tableSize: 15, tableLine: 1.35, tablePadding: 6,
  sticker: 64, chip: 34, fair: 18,
} as const;
export const SECTION_WIDTH = 2 * FRAME.padding + 2 * FRAME.columnWidth + FRAME.gutter;

/** How wide a character is, in ems of a system sans-serif, a little on the generous side: a line is never fitted too tight. */
function glyph(char: string): number {
  const code = char.codePointAt(0)!;
  if (code >= 0x1100) return 1.1;
  if (/\s/.test(char)) return 0.32;
  if ('iljtfI.,;:!|\'`()[]/'.includes(char)) return 0.34;
  if ('mwMW@%'.includes(char)) return 0.92;
  if (/\p{Lu}/u.test(char)) return 0.68;
  if (/\p{N}/u.test(char)) return 0.58;
  if (/\p{L}/u.test(char)) return code > 0x24f ? 0.75 : 0.56;
  return 0.62;
}
const CAUTION = 1.05;
/** How many lines `text` takes in a box of `width` pixels of room for text, breaking at spaces and, for a word wider than a line, anywhere. */
export function linesOf(text: string, width: number, size: number): number {
  let lines = 0;
  for (const line of text.replace(/\t/g, '    ').split(/\r\n|[\n\r\u2028\u2029]/u)) {
    lines++;
    let used = 0;
    for (const word of line.match(/\s+|\S+/gu) ?? []) {
      const length = [...word].reduce((sum, char) => sum + glyph(char) * size * CAUTION, 0);
      if (used && used + length > width) { lines++; used = 0; }
      if (length > width) {
        // A word that fills lines on its own breaks wherever the line ends.
        for (const char of word) {
          const advance = glyph(char) * size * CAUTION;
          if (used + advance > width) { lines++; used = 0; }
          used += advance;
        }
      } else used += length;
    }
  }
  return lines;
}

/** The height of a note, text box or shape that holds `text` at the debate's text size, in a box `width` wide. */
export function noteHeight(text: string, width: number, size: number = FRAME.textSize): number {
  const room = width - 2 * FRAME.notePadding;
  return Math.ceil(linesOf(text.trim(), room, size) * size * FRAME.lineHeight + 2 * FRAME.notePadding);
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
