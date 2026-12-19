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
