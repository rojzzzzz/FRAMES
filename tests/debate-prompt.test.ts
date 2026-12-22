import { expect, it } from 'vitest';
import { debatePrompt, type DebatePayload } from '../src/server/debate-prompt';

const payload = (turn: number, tone: 'joke' | 'serious' | null): DebatePayload => ({ debate: {
  id: 'd', turn, of: tone === 'joke' ? 4 : 6, tone, asked: tone, question: 'Egg or chicken?', asker: 'Rojz', agent: 'Codex',
  sides: { yours: 'Chicken', theirs: 'Egg' }, alone: false, posts: [{ ref: 'p1', from: 'theirs', kind: 'argument', text: 'Eggs came first.' }], board: 'Lab',
} });

it('tells the agent where a post number goes and that it never goes in the words people read', () => {
  const text = debatePrompt(payload(1, 'joke'));
  expect(text).toContain('Use post numbers such as p1 only in the "to", "on" and "fair" fields, never in your words.');
});

it('asks a serious turn to read the board first and a joke turn to use no tools', () => {
  expect(debatePrompt(payload(0, 'serious'))).toContain('Read the board and the project first');
  expect(debatePrompt(payload(1, 'joke'))).toContain('Use no tools.');
  expect(debatePrompt(payload(1, 'joke'))).not.toContain('Read the board and the project first');
});

it('tells a serious opening the real limits, so an answer that follows them is never cut', () => {
  const text = debatePrompt(payload(0, 'serious'));
  expect(text).toContain('an argument title of up to 60 characters');
  expect(text).toContain('its text of 3 to 4 sentences, up to 400 characters');
  expect(text).toContain('evidence with a title of up to 30 characters and up to 6 rows, a label of up to 16 characters and a value of up to 10');
});

it('tells the second side to show other evidence than what is on the board, or none, only when the first side posted some', () => {
  const theirs = payload(1, 'serious');
  theirs.debate.posts.push({ ref: 'p2', from: 'theirs', kind: 'evidence', text: 'Sales: Oct 4' });
  expect(debatePrompt(theirs)).toContain('Their evidence is already on the board: show something it does not show, or leave evidence out.');
  expect(debatePrompt(payload(1, 'serious'))).not.toContain('already on the board');
  expect(debatePrompt(payload(0, 'serious'))).not.toContain('already on the board');
});

it('tells a serious reply to answer their argument and their evidence, one reply each, with the real limit', () => {
  const text = debatePrompt(payload(2, 'serious'));
  expect(text).toContain('Write two replies of 2 to 3 sentences, up to 280 characters each: the first to their argument, the second to their evidence, or to their argument again if they posted no evidence. Each is about the post it answers.');
  expect(text).toContain('{"replies":[{"to":"<ref of their argument>","text":"…"},{"to":"<ref of their evidence>","text":"…"}]}');
});

it('tells a closing turn the real limits of its plan', () => {
  expect(debatePrompt(payload(4, 'serious'))).toContain('a title of up to 40 characters and up to 4 steps of up to 90 characters each');
});

it('leaves a joke turn as it was', () => {
  expect(debatePrompt(payload(1, 'joke'))).toContain('Give two one-line arguments, one reply to a post of the other side, and one sticker on a post of the other side. Use no tools.');
});
