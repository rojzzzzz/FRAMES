import { expect, it } from 'vitest';
import { FRAME, noteHeight, stack, stickerBox, tableHeight, textBoxHeight, type LayoutItem } from '../src/domain/debate-layout';

/** Heights the board really draws, measured in Edge with Segoe UI: what a note or text box needs to show every line of the sample, in px. */
const MEASURED = [
  { text: "Dinosaurs laid eggs. Case closed.", note: 59, reply: 59, heading: 90, steps: 60 },
  { text: "Something that was almost a chicken laid it.", note: 82, reply: 82, heading: 90, steps: 82 },
  { text: "Who kept that first egg warm? Exactly.", note: 82, reply: 82, heading: 90, steps: 60 },
  { text: "Launch in March, to a small group.", note: 59, reply: 82, heading: 90, steps: 60 },
  { text: "Wait until May, and launch once.", note: 59, reply: 59, heading: 90, steps: 60 },
  { text: "Nine people asked for this since October, and three customers want to start in spring. If we wait until May, we miss the moment they need it. We don’t need everything finished to learn from them.", note: 175, reply: 198, heading: 221, steps: 147 },
  { text: "Two of the five main parts still fail in testing, and one of them is signing in. People who can’t sign in won’t come back to check later. Eight more weeks covers both fixes and a full retest.", note: 175, reply: 175, heading: 221, steps: 147 },
  { text: "Edit, share and export already pass. Those are the three things the spring customers asked for by name.", note: 106, reply: 129, heading: 142, steps: 103 },
  { text: "Agreed on sign-in, so we fix that first. It’s one bug with a known cause. Import can wait if we load the data for them.", note: 129, reply: 129, heading: 142, steps: 103 },
  { text: "A sample workspace is a thoughtful way to let people explore, and it would avoid both failing steps. But anyone who likes what they see would then need to sign in and bring in their own work, which is where the tests fail today. I would also turn your last condition around: find out first whether users are blocked.", note: 245, reply: 291, heading: 325, steps: 212 },
  { text: "The support inbox counts rose from 1 in October to 5 in December, but the note does not say what people asked for, so it does not point to a particular feature to build first.", note: 152, reply: 175, heading: 195, steps: 147 },
  { text: "WWWWWW MMMM HHHH OOOO QQQQ GGGG DDDD NNNN UUUU AAAA RRRR TTTTWWWWWW MMMM HHHH OOOO QQQQ GGGG DDDD NNNN UUUU AAAA RRRR TTTT", note: 175, reply: 175, heading: 221, steps: 147 },
  { text: "iiiii lllll jjjjj ttttt fffff rrrrr iiiii lllll jjjjj ttttt fffff rrrrr iiiii lllll jjjjj ttttt", note: 82, reply: 82, heading: 116, steps: 82 },
  { text: "Fix sign-in by January 30.", note: 59, reply: 59, heading: 64, steps: 60 },
  { text: "Import the three customers’ data ourselves, then open the product to everyone in May.", note: 106, reply: 106, heading: 116, steps: 103 },
  { text: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", note: 152, reply: 152, heading: 195, steps: 125 },
  { text: "Supercalifragilisticexpialidocious and antidisestablishmentarianism are long", note: 106, reply: 106, heading: 142, steps: 82 },
  { text: "🦖➜🥚➜🐔", note: 59, reply: 59, heading: 64, steps: 60 },
  { text: "日本語のテキストはここにあります。日本語のテキストはここにあります。", note: 106, reply: 106, heading: 116, steps: 82 },
  { text: "Fix sign-in and import: Start the sprint by finding out why sign in and import fail, and whether real users are blocked. 100% of tests must pass (all 5) before the 1st of March; $1,200 budget.", note: 175, reply: 175, heading: 221, steps: 147 },
  { text: "line one\nline two is a little longer than line one\n\nline four", note: 152, reply: 152, heading: 168, steps: 125 },
  { text: "Ordinary text, with commas, and words, and more words, and a few more words so that it wraps a couple of times over.", note: 129, reply: 129, heading: 142, steps: 103 },
];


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

/** Fits every measured sample: never shorter than the board draws it (text would be cut), and at most one line taller, which is how far a wrapping guess may be off. */
const fits = (estimate: number, real: number, line: number) => estimate >= real && estimate <= real + line;
const lineOf = (size: number) => Math.ceil(size * FRAME.lineHeight);

it('sizes a note at the height the board draws it, to within a line', () => {
  for (const row of MEASURED) {
    expect(fits(noteHeight(row.text, FRAME.columnWidth, 16), row.note, lineOf(16)), `${row.text.slice(0, 30)}: ${noteHeight(row.text, FRAME.columnWidth, 16)} for ${row.note}`).toBe(true);
    const width = FRAME.columnWidth - FRAME.indent;
    expect(fits(noteHeight(row.text, width, 16), row.reply, lineOf(16)), `${row.text.slice(0, 30)}: ${noteHeight(row.text, width, 16)} for ${row.reply}`).toBe(true);
  }
});

it('sizes a bold heading and the steps of a plan, which are text boxes, at the height the board draws them', () => {
  for (const row of MEASURED) {
    expect(fits(textBoxHeight(row.text, FRAME.columnWidth, 18, true), row.heading, lineOf(18)), `${row.text.slice(0, 30)}: ${textBoxHeight(row.text, FRAME.columnWidth, 18, true)} for ${row.heading}`).toBe(true);
    expect(fits(textBoxHeight(row.text, FRAME.columnWidth, 15, false), row.steps, lineOf(15)), `${row.text.slice(0, 30)}: ${textBoxHeight(row.text, FRAME.columnWidth, 15, false)} for ${row.steps}`).toBe(true);
  }
});

it('is within a pixel for most samples, so a note rarely has a whole empty line under its text', () => {
  const exact = MEASURED.filter(row => noteHeight(row.text, FRAME.columnWidth, 16) - row.note <= 1).length;
  expect(exact).toBeGreaterThanOrEqual(Math.floor(MEASURED.length * 0.7));
});
