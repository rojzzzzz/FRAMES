import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { utimes } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { RunRecords } from '../src/server/run-records';
import { must, cleanup, project  } from './helpers';

const start = Date.parse('2026-12-10T10:00:00.000Z');
/** A clock the test moves by hand, so every time in a record is a value the test chose. */
function clock() {
  let now = start;
  return Object.assign(() => now, { advance(ms: number) { now += ms; } });
}
const runs = (folder: string) => join(folder, '.frames', 'runs');
const read = async (folder: string, name: string) => JSON.parse(await readFile(join(runs(folder), name), 'utf8')) as unknown;

test('a finished run is one file holding what was asked, applied, spent and done', async () => {
  const folder = await project('Run record ');
  try {
    const time = clock();
    const run = new RunRecords(folder, { now: time }).begin({ agent: 'Claude Code', taskId: 'ask-1' });
    time.advance(500); run.start();
    run.request({ product: 'Claude Code', origin: 'note', instructionChars: 2430, contextChars: 900 });
    run.asked({ model: 'opus', effort: 'high', fast: true });
    time.advance(700); run.mark('process');
    run.applied({ model: 'claude-opus-5-5', effort: 'high', speed: 'off' });
    time.advance(1800); run.mark('firstOutput');
    run.step('native', 'Write', 'notes.md');
    run.step('toolSearch', 'ToolSearch');
    run.step('guide', 'images');
    run.step('guide', 'images');
    run.step('stopped', 'Bash', 'rm -rf build');
    run.boardCall({ tool: 'board_outline', argChars: 2, resultChars: 340, status: 200, latencyMs: 12 });
    run.boardCall({ tool: 'read_objects', argChars: 31, resultChars: 120, status: 404, errorCode: 'not_found', latencyMs: 4 });
    run.usage({ inputTokens: 12, cacheReadTokens: 30000, cacheWriteTokens: 4000, outputTokens: 250, costUsd: 0.1234, turns: 3, agentDurationMs: 7000 });
    run.rateLimits([{ window: 'primary', usedPercent: 25, windowMinutes: 300, resetsAt: 1796933223 }]);
    time.advance(6000);
    await run.finish({ status: 'completed', explanation: 'The note now has one sentence.' });

    const [name, ...others] = await readdir(runs(folder));
    expect(others).toEqual([]);
    expect(name).toBe('2026-12-10T10-00-00-000Z-claude-code-ask-1.json');
    expect(await read(folder, must(name, 'name'))).toEqual({
      version: 1,
      agent: 'Claude Code',
      product: 'Claude Code',
      taskId: 'ask-1',
      request: { origin: 'note', instructionChars: 2430, contextChars: 900 },
      settings: {
        asked: { model: 'opus', effort: 'high', fast: true },
        applied: { model: 'claude-opus-5-5', effort: 'high', speed: 'off' },
      },
      times: {
        queued: '2026-12-10T10:00:00.000Z', started: '2026-12-10T10:00:00.500Z', process: '2026-12-10T10:00:01.200Z',
        firstOutput: '2026-12-10T10:00:03.000Z', ended: '2026-12-10T10:00:09.000Z',
      },
      durationMs: 8500,
      usage: { inputTokens: 12, cacheReadTokens: 30000, cacheWriteTokens: 4000, outputTokens: 250, costUsd: 0.1234, turns: 3, agentDurationMs: 7000 },
      rateLimits: [{ window: 'primary', usedPercent: 25, windowMinutes: 300, resetsAt: '2026-12-10T20:07:03.000Z' }],
      boardCalls: [
        { tool: 'board_outline', argChars: 2, resultChars: 340, status: 200, latencyMs: 12 },
        { tool: 'read_objects', argChars: 31, resultChars: 120, status: 404, errorCode: 'not_found', latencyMs: 4 },
      ],
      nativeTools: [{ name: 'Write', detail: 'notes.md' }],
      toolSearches: 1,
      guides: ['images'],
      approvals: [{ decision: 'stopped', tool: 'Bash', attempt: 'rm -rf build' }],
      outcome: { status: 'completed', explanationChars: 30 },
    });
  } finally { await cleanup(folder); }
});

test('a failed run keeps the code FRAMES showed and the agent\'s own error', async () => {
  const folder = await project('Run record failed ');
  try {
    const time = clock();
    const run = new RunRecords(folder, { now: time }).begin({ agent: 'Codex', taskId: 'ask:2' });
    run.start();
    run.agentError({ category: 'usageLimitExceeded', message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' });
    time.advance(2000);
    await run.finish({ status: 'failed', code: 'runtime_error', explanation: 'Codex could not complete the request. Check the host CLI and sign-in.' });

    const [name] = await readdir(runs(folder));
    expect(name).toBe('2026-12-10T10-00-00-000Z-codex-ask_2.json');
    expect(await read(folder, must(name, 'name'))).toMatchObject({
      agent: 'Codex', taskId: 'ask:2', durationMs: 2000,
      outcome: {
        status: 'failed', code: 'runtime_error', explanationChars: 69,
        agentError: { category: 'usageLimitExceeded', messageChars: 65, message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' },
      },
    });
  } finally { await cleanup(folder); }
});

test('only the newest runs are kept', async () => {
  const folder = await project('Run record pruning ');
  try {
    const time = clock();
    const records = new RunRecords(folder, { now: time, keep: 3 });
    for (let task = 1; task <= 5; task++) {
      const run = records.begin({ agent: 'Codex', taskId: `task-${task}` });
      time.advance(1000);
      await run.finish({ status: 'completed', explanation: 'ok' });
    }
    await writeFile(join(runs(folder), 'notes.txt'), 'not a run record');
    await records.begin({ agent: 'Codex', taskId: 'task-6' }).finish({ status: 'completed', explanation: 'ok' });
    expect((await readdir(runs(folder))).filter(name => name.endsWith('.json')).map(name => name.replace(/^.*Z-codex-/, ''))).toEqual(['task-4.json', 'task-5.json', 'task-6.json']);
    expect(await readFile(join(runs(folder), 'notes.txt'), 'utf8')).toBe('not a run record');
  } finally { await cleanup(folder); }
});

test('a record never holds the agent secret, a token or what a file tool wrote', async () => {
  const folder = await project('Run record secrets ');
  try {
    const secret = 'S3cretValue-abcdefghijklmnopqrstuvwxyz0123';
    const run = new RunRecords(folder, { secrets: [secret] }).begin({ agent: 'Claude Code', taskId: 'ask-3' });
    run.start();
    run.step('native', 'Bash', `curl -H "Authorization: Bearer ghp_abcdef123456" https://example.test/${secret}`);
    run.step('native', 'Bash', 'curl -H "X-Api-Key: abc123" --password hunter2 https://example.test');
    run.step('denied', 'Bash', `echo ${secret} > .env`);
    run.agentError({ message: `401 for key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz and ${secret}` });
    run.boardCall({ tool: 'edit_document', argChars: 9000, resultChars: 20, status: 200, latencyMs: 3 });
    run.boardCall({ tool: 'attach_asset', argChars: 100, resultChars: 200, status: 403, latencyMs: 3,
      errorMessage: `Refused ${join(folder, 'private.html')} and ${join(homedir(), 'scratch', 'private.html')}; Bearer ${secret}`,
      argumentShape: { [join(folder, 'private-key')]: { type: 'string', length: 12 } },
    });
    await run.finish({ status: 'failed', code: 'runtime_error', explanation: `Failed with ${secret}` });

    const [name] = await readdir(runs(folder));
    const text = await readFile(join(runs(folder), must(name, 'name')), 'utf8');
    for (const forbidden of [secret, 'ghp_abcdef123456', 'sk-ant-api03']) expect(text).not.toContain(forbidden);
    expect(text).not.toContain(folder);
    expect(text).not.toContain(homedir());
    expect(await read(folder, must(name, 'name'))).toMatchObject({ boardCalls: [
      { tool: 'edit_document' },
      { errorMessage: `Refused <project>${sep}private.html and ~${sep}scratch${sep}private.html; Bearer [hidden]`, argumentShape: { [`<project>${sep}private-key`]: { type: 'string', length: 12 } } },
    ] });
    expect(await read(folder, must(name, 'name'))).toMatchObject({
      nativeTools: [
        { name: 'Bash', detail: 'curl -H "Authorization: Bearer [hidden]" https://example.test/[hidden]' },
        { name: 'Bash', detail: 'curl -H "X-Api-Key: [hidden]" --password [hidden] https://example.test' },
      ],
      // Free text from an agent can echo a document, so it is kept as a size only.
      outcome: { agentError: { messageChars: 98 } },
    });
    expect(text).not.toContain('401 for key');
    // The reply an agent gave can quote the board, so a failed run keeps only its code and the size of what FRAMES said.
    expect(text).not.toContain('Failed with');
  } finally { await cleanup(folder); }
});

test('a run that cannot be written never fails the task', async () => {
  const folder = await project('Run record blocked ');
  try {
    await mkdir(join(folder, '.frames'), { recursive: true });
    // A file where the runs folder should be.
    await writeFile(runs(folder), 'in the way');
    const run = new RunRecords(folder).begin({ agent: 'Codex', taskId: 'ask-4' });
    await expect(run.finish({ status: 'completed', explanation: 'ok' })).resolves.toBeUndefined();
  } finally { await cleanup(folder); }
});

test('an agent that reports an impossible reset time still leaves a record', async () => {
  const folder = await project('Run record odd limit '); ;
  try {
    const run = new RunRecords(folder).begin({ agent: 'Codex', taskId: 'ask-5' });
    run.rateLimits([{ window: 'primary', usedPercent: 10, resetsAt: 1e20 }]);
    await expect(run.finish({ status: 'completed', explanation: 'ok' })).resolves.toBeUndefined();
    const [name] = await readdir(runs(folder));
    expect(await read(folder, must(name, 'name'))).toMatchObject({ rateLimits: [{ window: 'primary', usedPercent: 10 }], outcome: { status: 'completed' } });
  } finally { await cleanup(folder); }
});

test('an agent error keeps its size and category, and its words only when they are a known message', async () => {
  const folder = await project('Run record error text '); 
  try {
    const records = new RunRecords(folder);
    const echo = records.begin({ agent: 'Claude Code', taskId: 'echo' });
    echo.agentError({ category: 'error_during_execution', status: 400, message: 'The document says: my bank PIN is 4921' });
    await echo.finish({ status: 'failed', code: 'runtime_error', explanation: 'x' });
    const limit = records.begin({ agent: 'Codex', taskId: 'limit' });
    limit.agentError({ category: 'usageLimitExceeded', message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' });
    await limit.finish({ status: 'failed', code: 'runtime_error', explanation: 'x' });
    const outcomes = await Promise.all((await readdir(runs(folder))).sort().map(name => read(folder, name))) as { outcome: unknown }[];
    expect(outcomes.map(item => item.outcome)).toEqual([
      { status: 'failed', code: 'runtime_error', explanationChars: 1, agentError: { category: 'error_during_execution', status: 400, messageChars: 38 } },
      { status: 'failed', code: 'runtime_error', explanationChars: 1, agentError: { category: 'usageLimitExceeded', messageChars: 65, message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' } },
    ]);
  } finally { await cleanup(folder); }
});

test('commands, headers, JSON and paths in a step are written without credentials or the host\'s folders', async () => {
  const folder = await project('Run record shapes ');
  try {
    const run = new RunRecords(folder).begin({ agent: 'Codex', taskId: 'shapes' });
    const cases: [string, string][] = [
      ['OPENAI_API_KEY=abc node run.js', 'OPENAI_API_KEY=[hidden] node run.js'],
      ['GITHUB_TOKEN=ghp_x gh pr list', 'GITHUB_TOKEN=[hidden] gh pr list'],
      ['curl -H "Authorization: Basic dXNlcjpwdw==" https://x.test', 'curl -H "Authorization: Basic [hidden]" https://x.test'],
      ['{"token":"abc","name":"n"}', '{"token":"[hidden]","name":"n"}'],
      ['{\\"api_key\\": \\"abc\\"}', '{\\"api_key\\": \\"[hidden]\\"}'],
      ['curl -u user:pw https://x.test', 'curl -u [hidden] https://x.test'],
      ['git clone https://user:pw@github.com/a/b', 'git clone https://[hidden]@github.com/a/b'],
      ['type C:\\Users\\Jane Doe\\Downloads\\x.md', 'type ~\\Downloads\\x.md'],
      ['cat /home/jane/app/x.ts', 'cat ~/app/x.ts'],
      [`cat ${join(folder, 'notes.md')}`, `cat <project>${sep}notes.md`],
      [`cat ${join(homedir(), '.ssh', 'config')}`, `cat ~${sep}.ssh${sep}config`],
    ];
    for (const [input] of cases) run.step('native', 'Bash', input);
    run.step('stopped', 'Bash', `rm ${join(folder, 'notes.md')}`);
    await run.finish({ status: 'completed', explanation: 'ok' });
    const [name] = await readdir(runs(folder));
    const record = await read(folder, must(name, 'name')) as { nativeTools: { detail: string }[]; approvals: { attempt: string }[] };
    expect(record.nativeTools.map(tool => tool.detail)).toEqual(cases.map(([, expected]) => expected));
    expect(must(record.approvals[0], 'record.approvals[0]').attempt).toBe(`rm <project>${sep}notes.md`);
  } finally { await cleanup(folder); }
});

test('a run keeps at most 500 of each list and counts the rest', async () => {
  const folder = await project('Run record caps ');
  try {
    const run = new RunRecords(folder).begin({ agent: 'Codex', taskId: 'caps' });
    for (let call = 0; call < 505; call++) run.boardCall({ tool: 'board_outline', argChars: 2, resultChars: 3, status: 200, latencyMs: 1 });
    for (let tool = 0; tool < 502; tool++) run.step('native', 'Read', `file-${tool}.md`);
    for (let stop = 0; stop < 501; stop++) run.step('denied', 'Bash', `command ${stop}`);
    await run.finish({ status: 'completed', explanation: 'ok' });
    const [name] = await readdir(runs(folder));
    const record = await read(folder, must(name, 'name')) as { boardCalls: unknown[]; nativeTools: { detail: string }[]; approvals: unknown[]; omitted: unknown };
    expect([record.boardCalls.length, record.nativeTools.length, record.approvals.length]).toEqual([500, 500, 500]);
    expect(record.nativeTools.at(-1)?.detail).toBe('file-499.md');
    expect(record.omitted).toEqual({ boardCalls: 5, nativeTools: 2, approvals: 1 });
  } finally { await cleanup(folder); }
});

test('pruning goes on past a file it cannot delete and removes old temporary files', async () => {
  const folder = await project('Run record cleanup ');
  try {
    const time = clock();
    const records = new RunRecords(folder, { now: time, keep: 1 });
    await mkdir(join(runs(folder), '2000-01-01T00-00-00-000Z-x-stuck.json'), { recursive: true });
    await writeFile(join(runs(folder), '2000-01-02T00-00-00-000Z-x-old.json'), '{}');
    const stale = join(runs(folder), '.old-record.tmp'), fresh = join(runs(folder), '.new-record.tmp');
    await writeFile(stale, '{}'); await writeFile(fresh, '{}');
    const longAgo = new Date(Date.now() - 3_600_000);
    await utimes(stale, longAgo, longAgo);
    await records.begin({ agent: 'Codex', taskId: 'now' }).finish({ status: 'completed', explanation: 'ok' });
    expect((await readdir(runs(folder))).sort()).toEqual(['.new-record.tmp', '2000-01-01T00-00-00-000Z-x-stuck.json', '2026-12-10T10-00-00-000Z-codex-now.json']);
  } finally { await cleanup(folder); }
});
