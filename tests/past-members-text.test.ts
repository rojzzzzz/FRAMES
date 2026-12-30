import { expect, it } from 'vitest';
import { confirmQuestion, keptText, lastSeenText, mentionPresence, mentionSuggestions, removedText, unansweredText } from '../src/client/past-members-text';

const now = Date.parse('2030-03-20T12:00:00.000Z');
const ago = (seconds: number) => lastSeenText(new Date(now - seconds * 1000).toISOString(), now);

it('says when someone was last seen in the largest whole unit', () => {
  const day = 86_400;
  expect(ago(20)).toBe('just now');
  expect(ago(60)).toBe('1 minute ago');
  expect(ago(59 * 60)).toBe('59 minutes ago');
  expect(ago(3 * 3600)).toBe('3 hours ago');
  expect(ago(2 * day)).toBe('2 days ago');
  expect(ago(5 * day)).toBe('5 days ago');
  expect(ago(21 * day)).toBe('3 weeks ago');
  expect(ago(62 * day)).toBe('2 months ago');
  expect(ago(800 * day)).toBe('2 years ago');
  // A time nobody recorded says nothing.
  expect(lastSeenText(undefined, now)).toBe('');
});

it('asks before removing, and says what was removed and who was kept', () => {
  expect(confirmQuestion(1)).toBe('Remove 1 past member?');
  expect(confirmQuestion(3)).toBe('Remove 3 past members?');
  expect(removedText(1)).toBe('Removed 1 past member');
  expect(removedText(2)).toBe('Removed 2 past members');
  expect(keptText(['Carla'])).toBe('Carla came back online and was kept');
  expect(keptText(['Carla', 'Diego'])).toBe('Carla and Diego came back online and were kept');
  expect(keptText(['Carla', 'Diego', 'Bruno'])).toBe('Carla, Diego and Bruno came back online and were kept');
});

it('offers no @ suggestion for someone removed from the member list', () => {
  const participants = {
    a: { id: 'a', name: 'Bruno', kind: 'human' as const },
    b: { id: 'b', name: 'Brenda', kind: 'human' as const },
    c: { id: 'c', name: 'Codex', kind: 'agent' as const },
  };
  const names = (query: string, past: string[]) => mentionSuggestions(participants, query, new Set(past), new Set(), new Set(['c'])).map(actor => actor.name);

  expect(names('br', [])).toEqual(['Bruno', 'Brenda']);
  expect(names('br', ['a'])).toEqual(['Brenda']);
  expect(names('', ['a', 'b'])).toEqual(['Codex']);
  // A name already typed in full needs no suggestion.
  expect(names('Brenda', ['a'])).toEqual([]);
});

const person = (id: string, name: string) => ({ id, name, kind: 'human' as const });
const roster = {
  ana: person('ana', 'Ana'), bruno: person('bruno', 'Bruno'), carla: person('carla', 'Carla'), diego: person('diego', 'Diego'),
  claude: { id: 'claude', name: 'Claude', kind: 'agent' as const },
};

it('offers agents first, then the people online, then the rest', () => {
  const offered = mentionSuggestions(roster, '', new Set(), new Set(['diego', 'bruno']), new Set(['claude'])).map(actor => actor.name);
  expect(offered).toEqual(['Claude', 'Bruno', 'Diego', 'Ana', 'Carla']);
});

it('keeps agents and people online within the eight it offers', () => {
  const crowd = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${i}`, person(`p${i}`, `Person ${i}`)]));
  const offered = mentionSuggestions({ ...crowd, ...roster }, '', new Set(), new Set(['diego']), new Set(['claude'])).map(actor => actor.name);
  expect(offered).toEqual(['Claude', 'Diego', 'Person 0', 'Person 1', 'Person 2', 'Person 3', 'Person 4', 'Person 5']);
});

it('says an online person is online in their option’s name, and marks nobody when presence is unknown', () => {
  const online = new Set(['bruno', 'claude']);
  expect(mentionPresence(roster.bruno, online)).toEqual({ state: 'online', label: 'Bruno, online' });
  expect(mentionPresence(roster.ana, online)).toEqual({ state: 'offline' });
  expect(mentionPresence(roster.claude, online)).toEqual({});
  expect(mentionPresence(roster.ana, new Set())).toEqual({});
});

it('says that no agent will answer a mention of an agent that is renamed or turned off', () => {
  const agent = (id: string, name: string) => ({ id, name, kind: 'agent' as const });
  const board = { old: agent('old', 'Claude Code'), now: agent('now', 'Claude'), off: agent('off', 'Chatgpt'), more: agent('more', 'Codex'), ana: person('ana', 'Ana') };
  const said = (text: string) => unansweredText(text, board, new Set(['now']));

  expect(said('@Claude Code please look')).toBe('No agent will answer @Claude Code.');
  expect(said('ask @Chatgpt')).toBe('No agent will answer @Chatgpt.');
  expect(said('@Claude Code and @Chatgpt and @Codex')).toBe('No agent will answer @Claude Code, @Chatgpt or @Codex.');
  expect(said('@Claude Code @Chatgpt @Claude Code')).toBe('No agent will answer @Claude Code or @Chatgpt.');
  // An agent on now, a person, a name nobody has and an address are left alone.
  expect(said('@Claude and @Ana, ask @Nobody or mail me@Chatgpt')).toBeUndefined();
});

it('says so for an old name typed in another letter case, but not over a current name it starts with', () => {
  const agent = (id: string, name: string) => ({ id, name, kind: 'agent' as const });
  const board = { now: agent('now', 'Claude'), old: agent('old', 'Claude Code'), off: agent('off', 'Codex') };
  const said = (text: string) => unansweredText(text, board, new Set(['now']));

  expect(said('@codex are you there')).toBe('No agent will answer @Codex.');
  expect(said('@claude code, hi')).toBe('No agent will answer @Claude Code.');
  expect(said('@Claude code review please')).toBeUndefined();
  expect(said('@codexes and me@codex')).toBeUndefined();
});

it('holds back while the list is still completing a longer current name, not once the old name is all that was typed', () => {
  const agent = (id: string, name: string) => ({ id, name, kind: 'agent' as const });
  const board = { old: agent('old', 'Claude'), now: agent('now', 'Claude Code') };
  /** The box holds `text` with the list open for what follows its first `@`. */
  const said = (text: string) => unansweredText(text, board, new Set(['now']), { start: text.indexOf('@'), end: text.length });

  expect(said('hey @Claude')).toBe('No agent will answer @Claude.');
  expect(said('hey @Claude ')).toBe('No agent will answer @Claude.');
  expect(said('hey @Claude C')).toBeUndefined();
});
