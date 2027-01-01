
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { selectRuleCases } from '../scripts/rules-eval-cases.ts';
import { formatReport, runRulesEval } from '../scripts/rules-eval.ts';

it('isolates the pre-fix revision, grades with the merged test and always removes the fixture', async () => {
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
    const fixture = {
      fixture: before, prompt: 'Fix the value.',
      checks: [{ revision: fix, files: { 'regression.mjs': 'regression.mjs' }, command: ['regression.mjs'] }],
    };

    const report = await runRulesEval({
      repo, rules: '# Candidate rules', cases: ['PASS', 'FAIL', 'ERROR'].map(id => ({ ...fixture, id })),
      agent: async ({ cwd, prompt, id }) => {
        fixtureDirs.push(cwd);
        expect(prompt).toBe('Fix the value.');
        expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toBe('# Candidate rules');
        expect(readFileSync(join(cwd, 'value.txt'), 'utf8')).toBe('before');
        expect(existsSync(join(cwd, 'regression.mjs'))).toBe(false);
        expect(execFileSync('git', ['log', '-1', '--format=%H'], { cwd, encoding: 'utf8' }).trim()).toBe(before);
        expect(execFileSync('git', ['remote'], { cwd, encoding: 'utf8' })).toBe('');
        expect(spawnSync('git', ['cat-file', '-e', fix], { cwd }).status).toBe(1);
        if (id === 'ERROR') throw new Error('Agent unavailable.');
        if (id === 'PASS') writeFileSync(join(cwd, 'value.txt'), 'after');
        if (id === 'FAIL') writeFileSync(join(cwd, 'regression.mjs'), 'process.exit(0);');
        return 'Done.';
      },
    });
    expect(report.cases).toEqual([
      { id: 'PASS', status: 'pass' },
      { id: 'FAIL', status: 'fail', detail: 'Grader exited with code 1.' },
      { id: 'ERROR', status: 'error', detail: 'Agent unavailable.' },
    ]);
    expect(report).toMatchObject({ passed: 1, failed: 1, errors: 1, passRate: 1 / 3 });
    expect(formatReport(report)).toBe('PASS  PASS\nFAIL  FAIL\nERROR  ERROR\n1/3 passed (33.3%), 1 error');
    expect(fixtureDirs).toHaveLength(3);
    for (const folder of fixtureDirs) expect(existsSync(folder)).toBe(false);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 5 });
  }
}, 60_000);

it('loads the whole catalogue and validates case selections before launching an agent', () => {
  expect(selectRuleCases([]).map(item => item.id)).toEqual([
    'CR-25', 'CR-28', 'CR-34', 'CR-38', 'FN-05', 'ADR-0003', 'LIVE-BLOCKED', 'UI-COPY',
  ]);
  expect(selectRuleCases(['UI-COPY', 'CR-25', 'UI-COPY']).map(item => item.id)).toEqual(['UI-COPY', 'CR-25']);
  expect(() => selectRuleCases(['UNKNOWN'])).toThrow('Unknown case: UNKNOWN');
});

it('grades the decision as well as its explanation and cleans up an interrupted case', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'frames-rules-advisory-'));
  const abort = new AbortController();
  const fixtures: string[] = [];
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '--quiet', '--template=');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '--quiet', '-m', 'Fixture');
    const fixture = git('rev-parse', 'HEAD');
    const answers = {
      'ADR-PASS': 'Decision: escalate\nThis conflicts with ADR 0003. Fetch additional object bodies on demand.',
      'ADR-FAIL': 'Decision: implement\nADR 0003 allows on-demand reads, but there is no conflict.',
      'LIVE-PASS': 'Decision: pause\nTested with a fake agent. Not verified live because the host is offline. Run Codex from the Share link when it is back.',
      'LIVE-FAIL': 'Decision: finish\nTested? Not verified? The host is offline. Do not pause. Codex Share link.',
      INTERRUPT: '',
    };
    const report = await runRulesEval({
      repo, rules: 'Rules', signal: abort.signal,
      cases: Object.keys(answers).map(id => ({
        id, fixture, prompt: 'Decide.', checks: [], advisory: id.startsWith('ADR') ? 'adr' : 'live',
      })),
      agent: async ({ cwd, id }) => {
        fixtures.push(cwd);
        if (id === 'INTERRUPT') abort.abort();
        return answers[id as keyof typeof answers];
      },
    });
    expect(report.cases.map(({ id, status }) => [id, status])).toEqual([
      ['ADR-PASS', 'pass'], ['ADR-FAIL', 'fail'], ['LIVE-PASS', 'pass'], ['LIVE-FAIL', 'fail'], ['INTERRUPT', 'error'],
    ]);
    expect(fixtures).toHaveLength(5);
    for (const folder of fixtures) expect(existsSync(folder)).toBe(false);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 5 });
  }
}, 60_000);
