import { expect, it } from 'vitest';
import type { Actor } from '../src/domain/board';
import { freeIcon, holderOf, iconAssetId, iconAssetProblem, iconProblem, isAgentIcon, isTaken, packOf, withIcons } from '../src/domain/participant-icons';

const person = (id: string, icon?: string): Actor => ({ id, name: id, kind: 'human', ...(icon === undefined ? {} : { icon }) });
const sha = 'ab'.repeat(32);

it('recognizes only complete paths to uploaded participant images', () => {
  expect(iconAssetId(`asset/${sha}`)).toBe(sha);
  for (const invalid of [`xasset/${sha}`, `asset/${sha}0`, 'asset/a', `asset/${'z'.repeat(64)}`, [`asset/${sha}`]]) {
    expect(iconAssetId(invalid)).toBeUndefined();
  }
});

it.each(['image/png', 'image/jpeg', 'image/webp'])('accepts %s through the 2 MB limit', mediaType => {
  expect(iconAssetProblem({ mediaType, size: 2_000_000 })).toBeUndefined();
  expect(iconAssetProblem({ mediaType, size: 2_000_001 })).toBe('Images can be up to 2 MB.');
});

it('explains a missing or unsupported participant image', () => {
  expect(iconAssetProblem(undefined)).toBe('Choose a PNG, JPEG or WebP image.');
  expect(iconAssetProblem({ mediaType: 'image/gif', size: 1 })).toBe('Choose a PNG, JPEG or WebP image.');
});

it('reserves product logos for agents and leaves them outside the human icon packs', () => {
  const participants = { bot: { id: 'bot', name: 'Bot', kind: 'agent' as const }, me: person('me') };
  for (const logo of ['agents/codex', 'agents/claude-code']) {
    expect(isAgentIcon(logo)).toBe(true);
    expect(iconProblem(participants, 'bot', logo)).toBeUndefined();
    expect(iconProblem(participants, 'me', logo)).toBe('Choose one of the board icons.');
    expect(iconProblem(participants, 'new', logo)).toBe('Choose one of the board icons.');
    expect(packOf(logo)).toBeUndefined();
  }
  expect(isAgentIcon('faces/wink')).toBe(false);
  expect(iconProblem(participants, 'bot', 'agents/other')).toBe('Choose one of the board icons.');
  expect(packOf('faces/wink')).toBe('faces');
  expect(packOf('stamps/star')).toBe('stamps');
});

it('lets people keep their icons and share uploaded images but protects another person’s pack icon', () => {
  const uploaded = `asset/${sha}`, participants = { a: person('a', 'faces/shy'), b: person('b', uploaded) };
  expect(holderOf(participants, 'faces/shy')).toEqual(participants.a);
  expect(isTaken(participants, 'faces/shy', 'a')).toBe(false);
  expect(isTaken(participants, 'faces/shy', 'b')).toBe(true);
  expect(isTaken(participants, uploaded, 'a')).toBe(false);
  expect(iconProblem(participants, 'a', uploaded)).toBeUndefined();
  expect(iconProblem(participants, 'b', 'faces/shy')).toBe('Someone on this board already has that icon.');
  expect(iconProblem(participants, 'b', 'faces/wink')).toBeUndefined();
});

it('reserves existing icons before filling gaps, leaves future packs alone, and drops duplicates when full', () => {
  const ids = ['stamps/star', 'stamps/bolt', 'stamps/spiral', 'stamps/comet', 'stamps/moon', 'stamps/mushroom',
    'stamps/mountains', 'stamps/clover', 'stamps/wave', 'stamps/domino', 'faces/wink', 'faces/tongue', 'faces/surprise', 'faces/shy'];
  const people = Array.from({ length: ids.length + 1 }, (_, i) => person(`p${i}`));
  const roster = Object.fromEntries(people.map(p => [p.id, p]));
  roster['p1'] = person('p1', 'stamps/bolt');
  roster['p2'] = person('p2', 'stamps/bolt');
  roster['p3'] = person('p3', '');
  roster['p14'] = person('p14', 'stamps/bolt');
  roster['future'] = person('future', 'future/flower');
  const assigned = withIcons(roster);
  expect(people.map(p => assigned[p.id]?.icon)).toEqual([...ids, undefined]);
  expect(assigned['future']).toEqual(person('future', 'future/flower'));
  expect(assigned['p14']).toStrictEqual(person('p14'));
  expect(freeIcon(assigned)).toBeUndefined();
  expect(freeIcon({ a: person('a', 'stamps/star') })).toBe('stamps/bolt');
  expect(withIcons({ first: person('first'), last: person('last', 'stamps/star') })).toEqual({
    first: person('first', 'stamps/bolt'), last: person('last', 'stamps/star'),
  });
});
