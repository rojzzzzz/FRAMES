import { expect, it } from 'vitest';
import { applyEdits, EditFailure, search, slice } from '../src/server/document-source';

it('reads a one-line document in cuts that rejoin to the whole, without splitting a surrogate pair', () => {
  const source = '😀'.repeat(1000);
  let text = '';
  for (let part = slice(source, 0, 101); ; part = slice(source, part.nextOffset!, 101)) {
    expect([...part.source].join('')).toBe(part.source);
    text += part.source;
    if (part.nextOffset === undefined) break;
  }
  expect(text).toBe(source);
});

it('numbers lines, and a trailing newline does not add one', () => {
  expect(slice('a\nb\n', 2, 10)).toMatchObject({ totalLines: 2, startLine: 2, endLine: 2, source: 'b\n' });
  expect(search('a\nbb\nb', /b/g, 10).matches.map(match => [match.line, match.column])).toEqual([[2, 1], [2, 2], [3, 1]]);
});

it('counts overlapping occurrences as ambiguous and applies pairs in order', () => {
  expect(() => applyEdits('aaa', [{ old: 'aa', new: 'b' }])).toThrow(EditFailure);
  expect(applyEdits('a b', [{ old: 'a', new: 'b' }, { old: 'b b', new: 'c' }])).toBe('c');
});
