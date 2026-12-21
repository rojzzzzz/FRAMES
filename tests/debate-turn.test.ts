import { expect, it } from 'vitest';
import { parseTurn, turnSlots } from '../src/domain/debate-turn';

const fence = (value: unknown) => 'Here you go.\n```json\n' + JSON.stringify(value) + '\n```\nDone.';

it('allows each turn only what the plan gives it', () => {
  expect(turnSlots('joke', 0)).toEqual({ arguments: 2, replies: 0, stickers: 0, drawings: 0, evidence: 0, fair: 0, plans: 0 });
  expect(turnSlots('joke', 1)).toEqual({ arguments: 2, replies: 1, stickers: 1, drawings: 0, evidence: 0, fair: 0, plans: 0 });
  expect(turnSlots('joke', 2)).toEqual({ arguments: 0, replies: 1, stickers: 1, drawings: 1, evidence: 0, fair: 0, plans: 0 });
  expect(turnSlots('joke', 3)).toEqual({ arguments: 0, replies: 0, stickers: 0, drawings: 1, evidence: 0, fair: 0, plans: 0 });
  expect(turnSlots('serious', 0)).toMatchObject({ arguments: 1, evidence: 1, replies: 0, plans: 0 });
  expect(turnSlots('serious', 1)).toMatchObject({ arguments: 1, evidence: 1, replies: 0, plans: 0 });
  expect(turnSlots('serious', 2)).toMatchObject({ arguments: 0, replies: 2, fair: 0, plans: 0 });
  expect(turnSlots('serious', 3)).toMatchObject({ arguments: 0, replies: 2, fair: 0, plans: 0 });
  expect(turnSlots('serious', 4)).toMatchObject({ arguments: 0, replies: 0, fair: 1, plans: 1 });
  expect(turnSlots('serious', 5)).toMatchObject({ arguments: 0, replies: 0, fair: 1, plans: 1 });
});

it('reads the first answer of a joke: its tone, title, sides and two one-line arguments', () => {
  const result = parseTurn(fence({ tone: 'joke', title: 'Egg or chicken?', sides: ['The egg', 'The chicken'], say: ['Dinosaurs laid eggs. Case closed.', 'Something that was almost a chicken laid it.', 'A third line is one too many.'] }), 'joke', 0);
  expect(result).toMatchObject({ ok: true, tone: 'joke', title: 'Egg or chicken?', sides: ['The egg', 'The chicken'] });
  expect(result.ok && result.arguments.map(item => item.text)).toEqual(['Dinosaurs laid eggs. Case closed.', 'Something that was almost a chicken laid it.']);
});

it('finds the answer in a bare object, in a fence, or among other words', () => {
  const value = { say: ['One.'] };
  for (const reply of [JSON.stringify(value), fence(value), 'Sure! ' + JSON.stringify(value) + ' Hope that helps.']) {
    expect(parseTurn(reply, 'joke', 1)).toMatchObject({ ok: true, arguments: [{ text: 'One.' }] });
  }
});

it('fails with a reason when the answer holds nothing a turn may post', () => {
  expect(parseTurn('I think the egg.', 'joke', 0)).toEqual({ ok: false, reason: 'did not answer in the form FRAMES needs' });
  expect(parseTurn(fence({ say: [] }), 'joke', 0)).toEqual({ ok: false, reason: 'did not post anything' });
  expect(parseTurn(fence({ drawing: { emoji: 'x', caption: 'no emoji' } }), 'joke', 3)).toEqual({ ok: false, reason: 'did not post anything' });
  expect(parseTurn('{"say": [', 'joke', 0)).toEqual({ ok: false, reason: 'did not answer in the form FRAMES needs' });
});

it('ignores what the turn does not allow and cuts what is too long', () => {
  const long = 'word '.repeat(60);
  const result = parseTurn(fence({ say: [long], reply: { to: 'p1', text: 'not in turn 0' }, sticker: { on: 'p1', emoji: '😀' } }), 'joke', 0);
  expect(result.ok && result.replies).toEqual([]);
  expect(result.ok && result.stickers).toEqual([]);
  expect(result.ok && result.arguments[0]!.text.length).toBeLessThanOrEqual(120);
  expect(result.ok && result.arguments[0]!.text.endsWith('…')).toBe(true);
});

it('accepts a sticker only when it is one emoji, and a drawing only made of emoji and arrows', () => {
  const good = parseTurn(fence({ reply: { to: 'p2', text: 'Nope.' }, sticker: { on: 'p1', emoji: '🥱' }, draw: { emoji: '🦖➜🥚➜🐔', caption: 'The family tree' } }), 'joke', 2);
  expect(good).toMatchObject({ ok: true, replies: [{ to: 'p2', text: 'Nope.' }], stickers: [{ on: 'p1', emoji: '🥱' }], drawings: [{ emoji: '🦖➜🥚➜🐔', caption: 'The family tree' }] });
  const bad = parseTurn(fence({ reply: { to: 'p2', text: 'Nope.' }, sticker: { on: 'p1', emoji: 'lol' }, draw: { emoji: '<script>', caption: 'x' } }), 'joke', 2);
  expect(bad).toMatchObject({ ok: true, stickers: [], drawings: [] });
  const family = parseTurn(fence({ reply: { to: 'p2', text: 'Hm.' }, sticker: { on: 'p1', emoji: '👍🏽' } }), 'joke', 2);
  expect(family).toMatchObject({ stickers: [{ emoji: '👍🏽' }] });
});

it('reads a serious argument with its sources and one piece of evidence, and drops evidence without a source', () => {
  const result = parseTurn(fence({
    tone: 'serious', title: 'Launch in March or May?', sides: ['March', 'May'],
    argument: { title: 'Launch in March, to a small group.', text: 'Nine people asked for this since October.', sources: ['customer-requests', 'launch-plan', 'third', ''] },
    evidence: { kind: 'chart', title: 'Requests per month', source: 'customer-requests', rows: [{ label: 'Oct', value: 1 }, { label: 'Nov', value: 3 }, { label: 'Dec', value: 5 }] },
  }), 'serious', 0);
  expect(result).toMatchObject({ ok: true, tone: 'serious', arguments: [{ title: 'Launch in March, to a small group.', sources: ['customer-requests', 'launch-plan'] }],
    evidence: [{ kind: 'chart', title: 'Requests per month', source: 'customer-requests', rows: [{ label: 'Oct', value: 1 }, { label: 'Nov', value: 3 }, { label: 'Dec', value: 5 }] }] });
  const unsourced = parseTurn(fence({ argument: { title: 'T', text: 'Body.' }, evidence: { kind: 'chart', title: 'Made up', rows: [{ label: 'A', value: 9 }] } }), 'serious', 1);
  expect(unsourced).toMatchObject({ ok: true, evidence: [] });
});

it('keeps a chart to numbers and a table to words', () => {
  const chart = parseTurn(fence({ argument: { title: 'T', text: 'Body.' }, evidence: { kind: 'chart', title: 'C', source: 's', rows: [{ label: 'A', value: 'many' }, { label: 'B', value: -2 }, { label: 'C', value: 4 }] } }), 'serious', 1);
  expect(chart.ok && chart.evidence[0]!.rows).toEqual([{ label: 'C', value: 4 }]);
  const table = parseTurn(fence({ argument: { title: 'T', text: 'Body.' }, evidence: { kind: 'table', title: 'What passes', source: 's', rows: [{ label: 'Sign in', value: 'Fails' }, { label: 'Edit', value: 'Passes' }] } }), 'serious', 1);
  expect(table.ok && table.evidence[0]!.rows).toEqual([{ label: 'Sign in', value: 'Fails' }, { label: 'Edit', value: 'Passes' }]);
});

it('reads two replies, and a fair point with a closing plan of up to four steps', () => {
  const replies = parseTurn(fence({ replies: [{ to: 'p1', text: 'First.' }, { to: 'p2', text: 'Second.' }, { to: 'p3', text: 'Third.' }] }), 'serious', 2);
  expect(replies.ok && replies.replies.map(item => item.to)).toEqual(['p1', 'p2']);
  const closing = parseTurn(fence({ fair: 'p5', plan: { title: 'If we choose March', steps: ['Fix sign-in by January 30.', 'Import the data ourselves.', 'Open to everyone in May.', 'Four.', 'Five.'] } }), 'serious', 4);
  expect(closing).toMatchObject({ ok: true, fair: ['p5'], plans: [{ title: 'If we choose March', steps: ['Fix sign-in by January 30.', 'Import the data ourselves.', 'Open to everyone in May.', 'Four.'] }] });
});

it('takes the tone only from the first answer', () => {
  expect(parseTurn(fence({ tone: 'serious', say: ['x'] }), 'joke', 1)).toMatchObject({ ok: true, tone: undefined });
  expect(parseTurn(fence({ tone: 'other', say: ['x'] }), 'joke', 0)).toMatchObject({ ok: true, tone: undefined });
});

it('drops a post number the agent copied in front of its words and keeps a word that only starts with p', () => {
  const good = parseTurn(fence({ say: ['p4: Egg took a detour', 'p12 - Pancakes are round.'] }), 'joke', 0);
  expect(good).toMatchObject({ ok: true, arguments: [{ text: 'Egg took a detour' }, { text: 'Pancakes are round.' }] });
  const kept = parseTurn(fence({ say: ['Pizza first.', 'p4ncakes are round.'] }), 'joke', 0);
  expect(kept).toMatchObject({ ok: true, arguments: [{ text: 'Pizza first.' }, { text: 'p4ncakes are round.' }] });
  const drawn = parseTurn(fence({ draw: { emoji: '🥚➜🍳', caption: 'p4: Egg took a detour' } }), 'joke', 3);
  expect(drawn).toMatchObject({ ok: true, drawings: [{ caption: 'Egg took a detour' }] });
});

it('accepts a long drawing of emoji, arrows and marks, and still refuses words in it', () => {
  const long = '🌭➡️🍞➡️🥪❓ ⇒ 🥖 ⟶ 🌮 ➕ 🥙 ＝ 🤔💭';
  expect(parseTurn(fence({ draw: { emoji: long, caption: 'Sandwich family tree' } }), 'joke', 3)).toMatchObject({ ok: true, drawings: [{ emoji: long }] });
  expect(parseTurn(fence({ draw: { emoji: '🌭➡️🍞➡️🥪➡️🥖➡️🌮➡️🥙➡️🫓➡️🍔➡️🥨➡️🧆➡️🍕', caption: 'Very long' } }), 'joke', 3)).toMatchObject({ ok: true });
  expect(parseTurn(fence({ draw: { emoji: '🌭 is a sandwich', caption: 'x' } }), 'joke', 3)).toEqual({ ok: false, reason: 'did not post anything' });
});

it('cuts a long answer after its last whole sentence or, failing that, its last whole word, only far past what the prompt allows', () => {
  const sentences = 'First point stands. '.repeat(60) + 'Last point.';
  const cut = parseTurn(fence({ argument: { title: 'T', text: sentences, sources: [] } }), 'serious', 0);
  expect(cut.ok && cut.arguments[0]!.text).toMatch(/^(First point stands\. ?)+$/);
  const words = parseTurn(fence({ argument: { title: 'Spend the next sprint getting sign in and import to pass, because both launch options need them to work first, and then look at what people asked for in the support inbox this quarter and more', text: 'x', sources: [] } }), 'serious', 0);
  expect(words.ok && words.arguments[0]!.title).toBe('Spend the next sprint getting sign in and import to pass, because both launch options need them to work first, and then look at what people asked for in the…');
});

it('keeps an answer that is as long as the prompt allows, whole', () => {
  const sentence = (length: number) => 'Word '.repeat(Math.floor(length / 5)).trim().slice(0, length - 1) + '.';
  const answer = { argument: { title: sentence(60), text: sentence(400), sources: ['requests'] }, evidence: { kind: 'table', title: sentence(30), source: 'tests', rows: [{ label: 'L'.repeat(16), value: 'V'.repeat(10) }] } };
  const first = parseTurn(fence(answer), 'serious', 0);
  expect(first).toMatchObject({ ok: true, arguments: [{ title: answer.argument.title, text: answer.argument.text }], evidence: [{ title: answer.evidence.title, rows: [{ label: 'L'.repeat(16), value: 'V'.repeat(10) }] }] });
  const replies = [{ to: 'p1', text: sentence(280) }, { to: 'p2', text: sentence(280) }];
  expect(parseTurn(fence({ replies }), 'serious', 2)).toMatchObject({ ok: true, replies });
  const plan = { title: sentence(40), steps: [sentence(90), sentence(90), sentence(90), sentence(90)] };
  expect(parseTurn(fence({ fair: 'p3', plan }), 'serious', 4)).toMatchObject({ ok: true, plans: [plan] });
});
