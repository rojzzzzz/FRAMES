import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { findEncodingDamage, isCheckedForEncoding } from './encoding';

const bytes = (...values: number[]) => new Uint8Array(values);

test('flags text that is not UTF-8, with its line', () => {
  // "a\n" then Windows-1252 0x92, the right single quote "’", as Set-Content writes it
  expect(findEncodingDamage([{ path: 'a.ts', bytes: bytes(0x61, 0x0a, 0x43, 0x92, 0x73) }]))
    .toEqual([{ path: 'a.ts', line: 2, problem: 'not UTF-8' }]);
});

test('flags the replacement character left by a lossy conversion', () => {
  expect(findEncodingDamage([{ path: 'b.md', bytes: new TextEncoder().encode(`ok\nCodex${String.fromCharCode(0xfffd)}s sandbox`) }]))
    .toEqual([{ path: 'b.md', line: 2, problem: 'contains U+FFFD' }]);
});

test('accepts UTF-8 text, including non-ASCII characters', () => {
  expect(findEncodingDamage([{ path: 'c.md', bytes: new TextEncoder().encode('Codex’s sandbox — café …') }])).toEqual([]);
});

test('checks source, test and doc files, not images or kept-as-is fixtures', () => {
  expect(['src/a.ts', 'src/b.tsx', 'docs/c.md', 'scripts/d.mjs', 'package.json', '.github/workflows/ci.yml'].every(isCheckedForEncoding)).toBe(true);
  expect(['public/logo.png', 'tests/fixtures/latin1.html', 'proofs/evidence/x.md', 'board.frames'].some(isCheckedForEncoding)).toBe(false);
});

test('every source, test and doc file in the repository is UTF-8 without U+FFFD', async () => {
  const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(isCheckedForEncoding);
  expect(tracked.length).toBeGreaterThan(100);
  // Together, not one by one: the antivirus scans a file it has not seen as it opens, which took 19 s in turn and 3 s at once.
  expect(findEncodingDamage(await Promise.all(tracked.map(async path => ({ path, bytes: await readFile(path) }))))).toEqual([]);
});
