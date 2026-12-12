import { expect, it } from 'vitest';
import { isId, isRecord } from '../src/domain/validation';
import { maxAppStorageBytes } from '../src/domain/html-app';

it('accepts stable board IDs up to 128 characters, with punctuation only after the initial letter or digit', () => {
  for (const id of ['A', 'z', '0', 'b:1.c_d-2', 'Z'.repeat(128)]) expect(isId(id)).toBe(true);
  for (const id of [1, null, ['valid'], '', '-a', 'a/', 'a'.repeat(129)]) expect(isId(id)).toBe(false);
});

it('accepts records but rejects arrays, null and primitives at the board boundary', () => {
  expect(isRecord({})).toBe(true);
  for (const value of [null, [], false, 0, 'x']) expect(isRecord(value)).toBe(false);
});

it('gives each HTML card 48 KiB of storage', () => {
  expect(maxAppStorageBytes).toBe(49_152);
});
