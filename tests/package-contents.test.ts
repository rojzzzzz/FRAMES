import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const listFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? listFiles(join(dir, entry.name)).map(path => `${entry.name}/${path}`) : [entry.name]);

describe('package contents', () => {
  it('ships no test code, test fakes or disposable proofs', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8', shell: process.platform === 'win32' });
    const shipped: string[] = JSON.parse(out)[0].files.map((file: { path: string }) => file.path);
    expect(shipped.length).toBeGreaterThan(50);
    expect(shipped).toContain('image-preview.html');
    expect(shipped).toContain('dist/client/image-preview.html');
    expect(shipped.filter(path => /^(tests|proofs)\//.test(path) || /(^|\/)(deterministic-agent|[^/]*\.(test|spec)\.[cm]?[jt]sx?)/.test(path) || /^(vitest|playwright)\.config\./.test(path))).toEqual([]);
  });
});

describe('product source', () => {
  it('has no deterministic agent', () => {
    expect(existsSync('src/server/deterministic-agent.ts')).toBe(false);
    expect(existsSync('tests/deterministic-agent.ts')).toBe(true);
  });
});

describe('skill copies', () => {
  // Claude Code reads .claude/skills, Codex reads .agents/skills. Only .agents has kanvas.html, which the CLI there serves.
  it('keeps every skill in .claude/skills byte-identical to .agents/skills', () => {
    expect(readdirSync('.claude/skills').sort()).toEqual(['kanvas', 'task-workflow', 'verify']);
    expect(readdirSync('.agents/skills').sort()).toEqual(['kanvas', 'task-workflow', 'verify']);
    const copy = listFiles('.claude/skills').filter(file => !file.includes('__pycache__'));
    for (const skill of ['kanvas', 'task-workflow', 'verify']) expect(copy).toContain(`${skill}/SKILL.md`);
    for (const file of copy) {
      expect(readFileSync(`.claude/skills/${file}`).equals(readFileSync(`.agents/skills/${file}`)), file).toBe(true);
    }
  });
});

describe('proofs', () => {
  it('are hidden from searches', () => {
    expect(readFileSync('.ignore', 'utf8').split(/\r?\n/)).toContain('proofs/');
  });
});
