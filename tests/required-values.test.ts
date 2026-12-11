import { describe, expect, it } from 'vitest';
import { must } from './helpers';

describe('required test values', () => {
  it('reports which expected value is missing', () => {
    expect(() => must(undefined, 'first board object')).toThrow('Expected first board object to be defined');
  });
  it('preserves defined values, including falsy values and null', () => {
    const value = { id: 'object-1' };
    expect(must(value, 'object')).toBe(value);
    expect(must(0, 'count')).toBe(0);
    expect(must(false, 'flag')).toBe(false);
    expect(must('', 'text')).toBe('');
    expect(must(null, 'nullable value')).toBeNull();
  });
});
