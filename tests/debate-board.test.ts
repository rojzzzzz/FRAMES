import { expect, it } from 'vitest';
import { chartSvg } from '../src/server/debate-board';

const texts = (svg: string) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(match => match[1]!);

it('shortens chart labels to the room each bar has and the title to the room it has', () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({ label: 'A very long label number ' + index, value: index + 1 }));
  const svg = chartSvg('A title that is much too long to fit on one line of a small chart', rows, 0);
  const [title, ...rest] = texts(svg);
  expect(title!.length).toBeLessThanOrEqual(38);
  expect(title!.endsWith('…')).toBe(true);
  const labels = rest.filter((_, index) => index % 2 === 1);
  expect(labels).toHaveLength(6);
  for (const label of labels) expect(label.length).toBeLessThanOrEqual(6);
});

it('keeps short labels whole and draws valid text when a label has control characters or markup', () => {
  const svg = chartSvg('Requests', [{ label: 'Oct', value: 1 }, { label: 'a\u0001<b>&', value: 2 }], 1);
  expect(texts(svg)).toContain('Oct');
  expect(svg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  expect(svg).toContain('a&lt;b&gt;&amp;');
});
