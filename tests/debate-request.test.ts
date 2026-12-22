import { expect, it } from 'vitest';
import { parseDebateRequest, toneAsked } from '../src/domain/debate';

const claude = { id: 'claude', name: 'Claude Code' }, codex = { id: 'codex', name: 'Codex' };
const both = [claude, codex];

it('recognises a person asking one agent to debate another, in either order', () => {
  expect(parseDebateRequest('@Claude Code debate @Codex What came first, the egg or the chicken?', both))
    .toEqual({ agentIds: ['claude', 'codex'], question: 'What came first, the egg or the chicken?' });
  expect(parseDebateRequest('@Codex debate @Claude Code Should we launch in March or wait until May?', both))
    .toEqual({ agentIds: ['codex', 'claude'], question: 'Should we launch in March or wait until May?' });
});

it('accepts spacing, case and a colon after the word', () => {
  expect(parseDebateRequest('  @Claude Code   DEBATE: @Codex tabs or spaces', both)?.question).toBe('tabs or spaces');
  expect(parseDebateRequest('@Claude Code, debate @Codex - tabs or spaces', both)?.question).toBe('tabs or spaces');
});

it('lets one connected agent argue both sides', () => {
  expect(parseDebateRequest('@Codex debate Tabs or spaces?', [codex])).toEqual({ agentIds: ['codex', 'codex'], question: 'Tabs or spaces?' });
  expect(parseDebateRequest('@Codex debate @Codex Tabs or spaces?', [codex])?.agentIds).toEqual(['codex', 'codex']);
});

it.each([
  ['an ordinary mention', '@Claude Code what do you think of @Codex?'],
  ['debate somewhere after the start', 'Please @Claude Code debate @Codex tabs or spaces'],
  ['another word that starts with debate', '@Claude Code debated @Codex tabs or spaces'],
  ['debates', '@Claude Code debates @Codex tabs or spaces'],
  ['debate joined to another word by a hyphen', '@Claude Code debate-proof @Codex tabs or spaces'],
  ['a negation', '@Claude Code do not debate @Codex tabs or spaces'],
  ['no question', '@Claude Code debate @Codex'],
  ['only punctuation after the agents', '@Claude Code debate @Codex ?!'],
  ['the same agent twice with two connected', '@Claude Code debate @Claude Code tabs or spaces'],
  ['a person as the opponent', '@Claude Code debate @Alice tabs or spaces'],
  ['one agent without a second connected', '@Claude Code debate tabs or spaces'],
  ['an email address', 'me@Claude Code debate @Codex tabs'],
  ['an unknown agent', '@Gemini debate @Codex tabs or spaces'],
])('does not turn %s into a debate', (_, text) => {
  expect(parseDebateRequest(text, both)).toBeUndefined();
});

it('reads the name of an agent that is a prefix of another as the longer name', () => {
  const longer = { id: 'long', name: 'Claude Code Pro' };
  expect(parseDebateRequest('@Claude Code Pro debate @Codex hot or cold?', [claude, longer, codex])?.agentIds).toEqual(['long', 'codex']);
});

it('keeps a question up to 300 characters and cuts a longer one there', () => {
  const question = 'a'.repeat(400);
  expect(parseDebateRequest(`@Claude Code debate @Codex ${question}`, both)?.question).toHaveLength(300);
});

it('lets "for fun" or "seriously" decide the tone, and nothing else', () => {
  expect(toneAsked('Is a hot dog a sandwich, just for fun?')).toBe('joke');
  expect(toneAsked('FOR FUN: pineapple on pizza')).toBe('joke');
  expect(toneAsked('Seriously, should we move to Postgres?')).toBe('serious');
  expect(toneAsked('Should we move to Postgres, seriously?')).toBe('serious');
  expect(toneAsked('Should we move to Postgres?')).toBeUndefined();
  expect(toneAsked('Is it good to save for funding?')).toBeUndefined();
  expect(toneAsked('Should we do this seriously for fun?')).toBeUndefined();
  expect(toneAsked('Is the word "seriousness" a joke?')).toBeUndefined();
});
