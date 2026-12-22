import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('clean build', () => {
  it('pins the generated notices to LF in every checkout', () => {
    const attrs = execFileSync('git', ['check-attr', 'eol', 'text', '--', 'THIRD_PARTY_NOTICES.txt'], { encoding: 'utf8' });
    expect(attrs).toContain('eol: lf');
    expect(attrs).toContain('text: set');
  });

  it('pins shell scripts to LF, since bash on Windows fails on CRLF', () => {
    const attrs = execFileSync('git', ['check-attr', 'eol', '--', 'scripts/check.sh'], { encoding: 'utf8' });
    expect(attrs.trim()).toBe('scripts/check.sh: eol: lf');
  });

  it('writes notices with LF endings only', () => {
    execFileSync('node', ['scripts/notices.mjs'], { stdio: 'ignore' });
    expect(readFileSync('THIRD_PARTY_NOTICES.txt', 'utf8')).not.toContain('\r');
  });

  it('ignores Python bytecode caches', () => {
    const out = execFileSync('git', ['check-ignore', '.agents/skills/kanvas/__pycache__/x.pyc'], { encoding: 'utf8' });
    expect(out.trim()).toBe('.agents/skills/kanvas/__pycache__/x.pyc');
  });
});
