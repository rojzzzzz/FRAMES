import { expect, test } from 'vitest';
import { drawnRow, iconName, leftRow, presentNow, rowLabel, rowOf } from '../src/client/presence';
import type { Actor } from '../src/domain/board';

const person = (id: string, name: string): Actor => ({ id, name, kind: 'human' });
const claude: Actor = { id: 'claude', name: 'Claude', kind: 'agent' };
const participants = { host: person('host', 'Host'), ana: person('ana', 'Ana'), bruno: person('bruno', 'Bruno'), claude };
const names = (list: ReturnType<typeof presentNow>) => list.map(entry => entry.actor.name);

test('the row holds working agents first, then the others online in the order the host gave, never the viewer', () => {
  const list = presentNow(participants, new Set(['ana', 'host', 'bruno']), 'host', [claude]);
  expect(names(list)).toEqual(['Claude', 'Ana', 'Bruno']);
  expect(list.map(entry => entry.working)).toEqual([true, false, false]);
});

test('an agent shows only while it works, and someone this board does not know yet waits until it does', () => {
  expect(names(presentNow(participants, new Set(['claude', 'ana', 'stranger']), 'host', []))).toEqual(['Ana']);
});

test('the row’s name lists everyone online, and an icon’s name says when it is an agent at work', () => {
  const list = presentNow(participants, new Set(['ana', 'bruno']), 'host', [claude]);
  expect(rowLabel(list)).toBe('Online now: Claude, Ana, Bruno');
  expect(list.map(iconName)).toEqual(['Claude · working', 'Ana', 'Bruno']);
});

test('the row draws a few icons and counts the rest', () => {
  const list = presentNow(participants, new Set(['ana', 'bruno']), 'host', [claude]);
  expect(rowOf(list, 3)).toEqual({ shown: list, more: 0 });
  expect(rowOf(list, 1)).toEqual({ shown: list.slice(0, 1), more: 2 });
});

test('an icon that left is drawn where it was, so the icons that stay never change places', () => {
  const before = presentNow(participants, new Set(['ana', 'bruno']), 'host', [claude]);
  const now = before.filter(entry => entry.actor.id !== 'ana');
  const gone = leftRow(before, now);
  expect(drawnRow(now, gone).map(entry => [entry.actor.name, entry.leaving ?? false])).toEqual([['Claude', false], ['Ana', true], ['Bruno', false]]);
});

test('someone pushed into the count is still here, so their icon does not leave', () => {
  const before = presentNow(participants, new Set(['ana', 'bruno']), 'host', []);
  const now = presentNow(participants, new Set(['claude', 'ana', 'bruno']), 'host', [claude]);
  expect(leftRow(rowOf(before, 2).shown, now)).toEqual([]);
});
