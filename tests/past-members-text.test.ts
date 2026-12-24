import { expect, it } from 'vitest';
import { confirmQuestion, keptText, lastSeenText, mentionSuggestions, removedText } from '../src/client/past-members-text';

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
  const names = (query: string, past: string[]) => mentionSuggestions(participants, query, new Set(past)).map(actor => actor.name);

  expect(names('br', [])).toEqual(['Bruno', 'Brenda']);
  expect(names('br', ['a'])).toEqual(['Brenda']);
  expect(names('', ['a', 'b'])).toEqual(['Codex']);
  // A name already typed in full needs no suggestion.
  expect(names('Brenda', ['a'])).toEqual([]);
});
