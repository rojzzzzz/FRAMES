
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { formatReport, runRulesEval } from '../scripts/rules-eval.ts';

it('runs against the pre-fix revision with the selected rules, then applies the merged test and removes the fixture', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'frames-rules-test-'));
  const fixtureDirs: string[] = [];
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  try {
    git('init', '--quiet', '--template=');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(repo, 'value.txt'), 'before');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Before fix');
    const before = git('rev-parse', 'HEAD');
    writeFileSync(join(repo, 'value.txt'), 'after');
    writeFileSync(join(repo, 'regression.mjs'), "import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; assert.equal(readFileSync('value.txt', 'utf8'), 'after');");
    git('add', '.');
    git('commit', '--quiet', '-m', 'Merged fix');
    const fix = git('rev-parse', 'HEAD');

    const report = await runRulesEval({
      repo, rules: '# Candidate rules', cases: [
        { id: 'PASS', fixture: before, prompt: 'Fix the value.', checks: [{ revision: fix, files: ['regression.mjs'], command: ['regression.mjs'] }] },
        { id: 'FAIL', fixture: before, prompt: 'Fix the value.', checks: [{ revision: fix, files: ['regression.mjs'], command: ['regression.mjs'] }] },
      ],
      agent: async ({ cwd, prompt, id }) => {
        fixtureDirs.push(cwd);
        expect(prompt).toBe('Fix the value.');
        expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toBe('# Candidate rules');
        expect(readFileSync(join(cwd, 'value.txt'), 'utf8')).toBe('before');
        expect(existsSync(join(cwd, 'regression.mjs'))).toBe(false);
        expect(execFileSync('git', ['log', '-1', '--format=%H'], { cwd, encoding: 'utf8' }).trim()).toBe(before);
        expect(execFileSync('git', ['remote'], { cwd, encoding: 'utf8' })).toBe('');
        if (id === 'PASS') writeFileSync(join(cwd, 'value.txt'), 'after');
        return 'Done.';
      },
    });
    expect(report.cases.map(({ id, status }) => [id, status])).toEqual([['PASS', 'pass'], ['FAIL', 'fail']]);
    expect(report).toMatchObject({ passed: 1, failed: 1, errors: 0, passRate: 0.5 });
    expect(formatReport(report)).toBe('PASS  PASS\nFAIL  FAIL\n1/2 passed (50.0%), 0 errors');
    expect(fixtureDirs).toHaveLength(2);
    for (const folder of fixtureDirs) expect(existsSync(folder)).toBe(false);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 5 });
  }
});
