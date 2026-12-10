import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { RunRecords } from '../src/server/run-records';
import { cleanup, project } from './helpers';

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
    expect(await read(folder, name)).toEqual({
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
    expect(await read(folder, name)).toMatchObject({
      agent: 'Codex', taskId: 'ask:2', durationMs: 2000,
      outcome: {
        status: 'failed', code: 'runtime_error', explanationChars: 69,
        agentError: { category: 'usageLimitExceeded', message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' },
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
    await run.finish({ status: 'failed', code: 'runtime_error', explanation: `Failed with ${secret}` });

    const [name] = await readdir(runs(folder));
    const text = await readFile(join(runs(folder), name), 'utf8');
    for (const forbidden of [secret, 'ghp_abcdef123456', 'sk-ant-api03']) expect(text).not.toContain(forbidden);
    expect(await read(folder, name)).toMatchObject({
      nativeTools: [
        { name: 'Bash', detail: 'curl -H "Authorization: Bearer [hidden]" https://example.test/[hidden]' },
        { name: 'Bash', detail: 'curl -H "X-Api-Key: [hidden]" --password [hidden] https://example.test' },
      ],
      outcome: { agentError: { message: '401 for key=[hidden] and [hidden]' } },
    });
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
    expect(await read(folder, name)).toMatchObject({ rateLimits: [{ window: 'primary', usedPercent: 10 }], outcome: { status: 'completed' } });
  } finally { await cleanup(folder); }
});
