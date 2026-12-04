import { expect, it } from 'vitest';
import { compare } from '../src/client/agent-conflicts';

it('marks the words each side changes, and shows a partial geometry proposal against the same fields', () => {
  expect(compare('text', 'Ship to 40 partners by March 14', 'Ship to 25 partners by March 7')).toEqual({
    current: [{ text: 'Ship to ' }, { text: '40', changed: true }, { text: ' partners by March ' }, { text: '14', changed: true }],
    proposed: [{ text: 'Ship to ' }, { text: '25', changed: true }, { text: ' partners by March ' }, { text: '7', changed: true }],
  });
  expect(compare('text', 'Timeline', 'Agent timeline').proposed).toEqual([{ text: 'Agent timeline', changed: true }]);
  const geometry = compare('geometry', { x: 320, y: 200, width: 280, height: 160, rotation: 0 }, { y: 240, width: 360 });
  expect(geometry.current.map(p => p.text).join('')).toBe('y 200  w 280');
  expect(geometry.proposed.filter(p => p.changed).map(p => p.text)).toEqual(['240', '360']);
});

it('shows fractional geometry changes in the conflict comparison', () => {
  expect(compare('geometry', { x: 320.1 }, { x: 320.4 })).toEqual({
    current: [{ text: 'x ' }, { text: '320.1', changed: true }],
    proposed: [{ text: 'x ' }, { text: '320.4', changed: true }],
  });
});
