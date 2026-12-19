import { expect, it } from 'vitest';
import { FRAME, noteHeight, stack, stickerBox, tableHeight, type LayoutItem } from '../src/domain/debate-layout';

const item = (id: string, extra: Partial<LayoutItem> = {}): LayoutItem => ({ id, kind: 'argument', column: 0, width: FRAME.columnWidth, height: 100, indent: 0, above: 0, below: 0, ...extra });
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

it('sizes a note from its words: more text, taller note, and always room for the padding', () => {
  const short = noteHeight('Dinosaurs laid eggs.', FRAME.columnWidth), long = noteHeight('word '.repeat(100), FRAME.columnWidth);
  expect(short).toBeGreaterThanOrEqual(36 + 16 * 1.45);
  expect(short).toBeLessThan(90);
  expect(long).toBeGreaterThan(short * 6);
  expect(noteHeight('', FRAME.columnWidth)).toBe(noteHeight(' ', FRAME.columnWidth));
});

it('counts a line break, a long unbroken word and wide characters as the lines they take', () => {
  const one = noteHeight('Fine', FRAME.columnWidth);
  expect(noteHeight('Fine\nFine\nFine', FRAME.columnWidth)).toBeGreaterThanOrEqual(one + 2 * 16 * 1.45 - 1);
  expect(noteHeight('x'.repeat(200), FRAME.columnWidth)).toBeGreaterThan(one + 3 * 16 * 1.45);
  expect(noteHeight('日本語'.repeat(30), FRAME.columnWidth)).toBeGreaterThan(noteHeight('abc'.repeat(30), FRAME.columnWidth));
});

it('gives a table a row for each line of text it takes', () => {
  expect(tableHeight([['Check', ''], ['Sign in', 'Fails'], ['Edit', 'Passes']], FRAME.columnWidth)).toBeGreaterThanOrEqual(3 * 32);
  expect(tableHeight([['Check', ''], ['A very long name for a check that has to wrap around', 'Fails']], FRAME.columnWidth))
    .toBeGreaterThan(tableHeight([['Check', ''], ['Sign in', 'Fails']], FRAME.columnWidth));
});

it('stacks each column from the top below the side header, without overlap, whatever the heights', () => {
  const items = [item('a1', { height: 60 }), item('a2', { height: 400 }), item('b1', { column: 1, height: 250 }), item('a3', { height: 80 }), item('b2', { column: 1, height: 90 })];
  const { boxes, height } = stack(items, new Set());
  expect(boxes['a1']).toMatchObject({ x: FRAME.padding, y: FRAME.header });
  expect(boxes['b1']).toMatchObject({ x: FRAME.padding + FRAME.columnWidth + FRAME.gutter, y: FRAME.header });
  const placed = items.map(entry => boxes[entry.id]!);
  for (const a of placed) for (const b of placed) if (a !== b) expect(overlaps(a, b)).toBe(false);
  expect(height).toBeGreaterThanOrEqual(Math.max(...placed.map(box => box.y + box.height)) + FRAME.footer);
});

it('puts a reply under the note it answers, indented, ahead of later notes', () => {
  const items = [item('a1'), item('e1', { kind: 'evidence' }), item('r1', { kind: 'reply', to: 'a1', indent: FRAME.indent, width: FRAME.columnWidth - FRAME.indent }), item('r2', { kind: 'reply', to: 'e1', indent: FRAME.indent, width: FRAME.columnWidth - FRAME.indent })];
  const { boxes } = stack(items, new Set());
  const order = ['a1', 'r1', 'e1', 'r2'].map(id => boxes[id]!.y);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(boxes['r1']!.x).toBe(FRAME.padding + FRAME.indent);
  expect(boxes['r1']!.width).toBe(FRAME.columnWidth - FRAME.indent);
});

it('keeps room for what hangs off a note: a sticker above it, and a source or a fair point below', () => {
  const plain = stack([item('a1'), item('a2')], new Set()).boxes;
  const hung = stack([item('a1', { below: 34 }), item('a2', { above: 24 })], new Set()).boxes;
  expect(hung['a2']!.y - hung['a1']!.y).toBeGreaterThanOrEqual(plain['a2']!.y - plain['a1']!.y + 34 + 24);
});

it('leaves an object someone moved where they put it, and stacks the rest around it', () => {
  const items = [item('a1'), item('a2'), item('a3')];
  const { boxes } = stack(items, new Set(['a2']));
  expect(boxes['a2']).toBeUndefined();
  expect(boxes['a3']!.y).toBe(boxes['a1']!.y + 100 + FRAME.gap);
});

it('puts a reply whose target is gone at the end of its column', () => {
  const { boxes } = stack([item('a1'), item('r1', { kind: 'reply', to: 'gone' }), item('a2')], new Set());
  expect(boxes['r1']!.y).toBeGreaterThan(boxes['a2']!.y);
});

it('places a sticker on the top right corner of its note', () => {
  const target = { x: 28, y: 100, width: 300, height: 80 };
  const sticker = stickerBox(target);
  expect(sticker.x + sticker.width / 2).toBeGreaterThan(target.x + target.width - 40);
  expect(sticker.y).toBeLessThan(target.y);
  expect(sticker.y + sticker.height).toBeGreaterThan(target.y);
});
