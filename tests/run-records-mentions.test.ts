import { writeFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { agentSecret } from '../src/server/agent-secret';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { runCodexTurn } from '../src/server/codex-app-server';
import { noRun, type Usage } from '../src/server/run-records';
import { createBoardServer } from '../src/server/http';
import { connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, must, cleanup, object, project  } from './helpers';

const folders: string[] = [];
afterEach(async () => { for (const folder of folders.splice(0)) await cleanup(folder); });
const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };

/** The code both fake agents share: the board calls a real agent makes through `frames mcp`, sent to the host the same way. */
const callBoard = (hostFile: string, agent: string, outFile: string) => `
  import { readFileSync, appendFileSync } from 'node:fs';
  const host = JSON.parse(readFileSync(${JSON.stringify(hostFile)}, 'utf8'));
  async function board(tool, args) {
    const response = await fetch(host.url + 'api/agent/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + host.secret, 'X-Frames-Agent': ${JSON.stringify(agent)} },
      body: JSON.stringify({ requestId: 'call-' + Math.random().toString(36).slice(2), tool, arguments: args }),
    });
    const text = await response.text();
    appendFileSync(${JSON.stringify(outFile)}, JSON.stringify({ tool, argChars: JSON.stringify(args).length, resultChars: text.length, status: response.status }) + '\\n');
  }
`;

/** Starts a board server like the host's with `adapter`, saves "@name <text>" on a note and waits for the task. */
async function mention(folder: string, name: string, adapter: (tools: { hostFile: string }) => AgentAdapter, text = 'shorten this') {
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch checklist' } } }] });
  const secret = await agentSecret(folder);
  const hostFile = join(folder, 'host.json');
  const server = createBoardServer(store, 'run-record-host', join(folder, 'client'), secret, connectAgents({ [name]: adapter({ hostFile }) }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await writeFile(hostFile, JSON.stringify({ url, secret }));
  try {
    await server.agentsConnected();
    const agent = Object.values(store.read().participants).find(actor => actor.kind === 'agent')!;
    const message = { id: 'ask', text: `@${name} ${text}`, mentions: [agent.id], selection: [] };
    const saved = await fetch(url + 'api/commands', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mention', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'plan', message } }] }) });
    expect(saved.status).toBe(200);
    await server.idleAgentTasks();
    await store.idle();
  } finally {
    const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed;
  }
  const runs = join(folder, '.frames', 'runs');
  const files = await readdir(runs);
  expect(files).toHaveLength(1);
  const record = JSON.parse(await readFile(join(runs, must(files[0], 'files[0]')), 'utf8')) as Record<string, any>;
  return { secret, file: files[0], record, answer: store.read().discussions[0]?.messages.at(-1)?.text, text: await readFile(join(runs, must(files[0], 'files[0]')), 'utf8') };
}

const claudeFake = (hostFile: string, calls: string, scenario: { bulkMegabytes?: number; [key: string]: unknown }) => `
  ${callBoard(hostFile, 'Claude Code', calls)}
  const scenario = ${JSON.stringify(scenario)};
  for await (const chunk of process.stdin) void chunk;
  const args = process.argv.slice(2), session = args[args.indexOf('--session-id') + 1];
  const emit = event => console.log(JSON.stringify(event));
  emit({ type: 'system', subtype: 'init', session_id: session, model: 'claude-opus-5-5', tools: ['Write', 'mcp__frames__board_outline'], mcp_servers: [{ name: 'frames', status: 'connected' }] });
  emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1796932800, rateLimitType: 'five_hour', unifiedWindows: {
    five_hour: { utilization: 0.47, resetsAt: 1796932800, status: 'allowed' }, seven_day: { utilization: 0.63, resetsAt: 1797235200, status: 'allowed' } } } });
  emit({ type: 'assistant', session_id: session, message: { content: [{ type: 'tool_use', id: 't1', name: 'ToolSearch', input: { query: 'frames' } }] } });
  emit({ type: 'assistant', session_id: session, message: { content: [{ type: 'tool_use', id: 't2', name: 'Skill', input: { skill: 'frames-guides:large-documents' } }] } });
  emit({ type: 'assistant', session_id: session, message: { content: [{ type: 'tool_use', id: 't3', name: 'Write', input: { file_path: 'notes.md', content: 'SECRET DOCUMENT TEXT' } }] } });
  emit({ type: 'user', session_id: session, message: { content: [{ type: 'tool_result', tool_use_id: 't3', is_error: false, content: 'ok' }] } });
  for (let megabyte = 0; megabyte < (scenario.bulkMegabytes ?? 0); megabyte++) emit({ type: 'assistant', session_id: session, message: { content: [{ type: 'text', text: 'x'.repeat(1024 * 1024) }] } });
  await board('board_outline', {});
  await board('read_objects', { ids: [] });
  await board('read_guide', { name: 'images' });
  emit({ type: 'result', subtype: scenario.subtype ?? 'success', session_id: session, is_error: scenario.error ?? false, api_error_status: scenario.apiStatus ?? null,
    result: scenario.result ?? 'Shortened.', duration_ms: 7000, duration_api_ms: 6500, num_turns: 4, total_cost_usd: 0.1234, fast_mode_state: 'off', fast_mode_disabled_reason: 'extra_usage_disabled',
    usage: { input_tokens: 12, cache_read_input_tokens: 30000, cache_creation_input_tokens: 4000, output_tokens: 250 },
    modelUsage: { 'claude-opus-5-5': { inputTokens: 12 } }, permission_denials: scenario.denials ?? [] });
`;

async function claudeMention(folder: string, scenario: { bulkMegabytes?: number; [key: string]: unknown }) {
  return mention(folder, 'Claude Code', ({ hostFile }) => {
    const mock = join(folder, 'claude.mjs'), calls = join(folder, 'calls.jsonl');
    writeFileSync(mock, claudeFake(hostFile, calls, scenario));
    return claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => ({ model: 'opus', effort: 'high', fast: true }));
  });
}

test('a Claude Code mention leaves a complete record', async () => {
  const folder = await project('Claude record '); folders.push(folder);
  const { record, file, secret, text } = await claudeMention(folder, {});
  expect(file).toMatch(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-claude-code-ask\.json$/);
  const calls = (await readFile(join(folder, 'calls.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { tool: string; argChars: number; resultChars: number; status: number });
  expect(calls.map(call => [call.tool, call.argChars, call.status])).toEqual([['board_outline', 2, 200], ['read_objects', 10, 400], ['read_guide', 17, 200]]);
  expect(record).toMatchObject({
    version: 1,
    agent: 'Claude Code', product: 'Claude Code', taskId: 'ask',
    request: { origin: 'note', instructionChars: expect.any(Number), contextChars: expect.any(Number) },
    settings: { asked: { model: 'opus', effort: 'high', fast: true }, applied: { model: 'claude-opus-5-5', speed: 'off', speedReason: 'extra_usage_disabled' } },
    rateLimits: [
      { window: 'five_hour', usedPercent: 47, windowMinutes: 300, resetsAt: '2026-12-10T20:00:00.000Z' },
      { window: 'seven_day', usedPercent: 63, windowMinutes: 10080, resetsAt: '2026-12-14T08:00:00.000Z' },
    ],
    usage: { inputTokens: 12, cacheReadTokens: 30000, cacheWriteTokens: 4000, outputTokens: 250, costUsd: 0.1234, turns: 4, agentDurationMs: 7000, apiDurationMs: 6500 },
    boardCalls: [
      { tool: 'board_outline', argChars: 2, resultChars: must(calls[0], 'calls[0]').resultChars, status: 200, latencyMs: expect.any(Number) },
      { tool: 'read_objects', argChars: 10, resultChars: must(calls[1], 'calls[1]').resultChars, status: 400, errorCode: 'invalid_arguments', latencyMs: expect.any(Number) },
      { tool: 'read_guide', argChars: 17, resultChars: must(calls[2], 'calls[2]').resultChars, status: 200, latencyMs: expect.any(Number) },
    ],
    nativeTools: [{ name: 'Write', detail: 'notes.md' }],
    toolSearches: 1,
    guides: ['large-documents', 'images'],
    approvals: [],
    outcome: { status: 'completed', explanationChars: 10 },
  });
  expect(record['request'].instructionChars + record['request'].contextChars).toBeGreaterThan(2000);
  const { queued, started, process, firstOutput, ended } = record['times'] as Record<string, string>;
  expect([queued, started, process, firstOutput, ended].map(time => Date.parse(must(time, 'time')))).toEqual([...[queued, started, process, firstOutput, ended].map(time => Date.parse(must(time, 'time')))].sort((a, b) => a - b));
  expect(record['durationMs']).toBe(Date.parse(must(ended, 'ended')) - Date.parse(must(started, 'started')));
  expect(text).not.toContain(secret);
  expect(text).not.toContain('SECRET DOCUMENT TEXT');
});

test('board call records retain error messages and argument shapes without argument content', async () => {
  const folder = await project('Asset call record '); folders.push(folder);
  const { record, text } = await mention(folder, 'Writer', () => ({
    async open() {
      return { async run(_payload, context) {
        await context.call('attach_asset', { basedOn: 0, name: 'Pomodoro timer', text: '<h1>PRIVATE HTML SOURCE</h1>' });
        await context.call('read_objects', { ids: ['PRIVATE OBJECT ID'] });
        await context.call('board_outline', { unknown: { nested: 'PRIVATE NESTED CONTENT' }, nil: null, enabled: true });
        await context.call('read_objects', { ids: [join(folder, 'private-document')] });
        return { status: 'completed', explanation: 'Done.' };
      } };
    },
  }));
  expect(record['boardCalls']).toMatchObject([
    { tool: 'attach_asset', errorCode: 'unsupported_file', errorMessage: 'For inline text, send name with an .html, .md or .svg extension (e.g. timer.html) and text with its source. Do not send path.', argumentShape: { basedOn: { type: 'number' }, name: { type: 'string', length: 14 }, text: { type: 'string', length: 28 } } },
    { tool: 'read_objects', argumentShape: { ids: { type: 'array', length: 1 } } },
    { tool: 'board_outline', argumentShape: { unknown: { type: 'object', length: 1 }, nil: { type: 'null' }, enabled: { type: 'boolean' } } },
    { tool: 'read_objects', argumentShape: { ids: { type: 'array', length: 1 } } },
  ]);
  for (const content of ['PRIVATE HTML SOURCE', 'Pomodoro timer', 'PRIVATE OBJECT ID', 'PRIVATE NESTED CONTENT', folder]) expect(text).not.toContain(content);
});

test('a Claude Code turn that fails records what Claude Code said', async () => {
  const folder = await project('Claude failed record '); folders.push(folder);
  const { record, answer } = await claudeMention(folder, { error: true, subtype: 'error_during_execution', apiStatus: 429, result: 'API Error: 429 You have hit your usage limit. Try again at 8:50 AM.' });
  expect(answer).toBe('Claude Code usage limit reached: API Error: 429 You have hit your usage limit. Try again at 8:50 AM.');
  expect(record['outcome']).toEqual({
    status: 'failed', code: 'runtime_error', explanationChars: 100,
    agentError: { category: 'error_during_execution', status: 429, messageChars: 67, message: 'API Error: 429 You have hit your usage limit. Try again at 8:50 AM.' },
  });
  expect(record['usage'].costUsd).toBe(0.1234);
});

test('a Claude Code run that prints more than the old buffer still leaves its record', async () => {
  const folder = await project('Claude bulk record '); folders.push(folder);
  // 72 MB of events before the result: more than the 64 MB execFile could hold.
  const { record } = await claudeMention(folder, { bulkMegabytes: 72 });
  expect(record['outcome']).toEqual({ status: 'completed', explanationChars: 10 });
  expect(record['usage'].costUsd).toBe(0.1234);
  expect(record['boardCalls'].map((call: { tool: string }) => call.tool)).toEqual(['board_outline', 'read_objects', 'read_guide']);
}, 60_000);

test('a Claude Code denial is kept with what it tried', async () => {
  const folder = await project('Claude denied record '); folders.push(folder);
  const { record } = await claudeMention(folder, { denials: [{ tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: 'Clean up' } }] });
  expect(record['approvals']).toEqual([{ decision: 'denied', tool: 'Bash', attempt: 'rm -rf build' }]);
  expect(record['outcome']).toMatchObject({ status: 'failed', code: 'permission_denied' });
});

const codexFake = (hostFile: string, calls: string, scenario: object) => `
  ${callBoard(hostFile, 'Codex', calls)}
  import { createInterface } from 'node:readline';
  const scenario = ${JSON.stringify(scenario)};
  const send = message => console.log(JSON.stringify(message));
  const notify = (method, params) => send({ method, params: { threadId: 'thread-1', turnId: 'turn-1', ...params } });
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(line);
    if (method === 'initialize') send({ id, result: {} });
    if (method === 'thread/start') send({ id, result: { thread: { id: 'thread-1' }, model: 'gpt-6.1-terra', serviceTier: 'priority', approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite', networkAccess: false }, reasoningEffort: 'low' } });
    if (method === 'turn/start') {
      send({ id, result: { turn: { id: 'turn-1' } } });
      notify('turn/started', { turn: { id: 'turn-1' } });
      notify('item/completed', { item: { type: 'agentMessage', phase: 'commentary', text: 'Looking.' } });
      await board('board_outline', {});
      await board('read_guide', { name: 'large-documents' });
      notify('item/completed', { item: { type: 'mcpToolCall', server: 'frames', tool: 'board_outline', status: 'completed', arguments: {} } });
      notify('item/completed', { item: { type: 'commandExecution', command: 'cat .frames/guides/skills/images/SKILL.md', status: 'completed' } });
      notify('item/completed', { item: { type: 'fileChange', status: 'completed', changes: [{ path: 'C:\\\\Users\\\\Jane\\\\proj\\\\notes.md', kind: 'add', diff: 'SECRET DOCUMENT TEXT' }] } });
      notify('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 38315, inputTokens: 38252, cachedInputTokens: 13696, cacheWriteInputTokens: 5, outputTokens: 63, reasoningOutputTokens: 12 }, modelContextWindow: 475000 } });
      send({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1796933223 }, secondary: { usedPercent: 4, windowDurationMins: 10080, resetsAt: 1797520023 } } } });
      if (scenario.approval) { send({ id: 90, method: 'item/commandExecution/requestApproval', params: { command: 'git push origin main' } }); continue; }
      if (scenario.limit) {
        const error = { message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.', codexErrorInfo: 'usageLimitExceeded' };
        notify('error', { error, willRetry: false });
        notify('turn/completed', { turn: { id: 'turn-1', status: 'failed', error } });
        continue;
      }
      notify('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: 'Shortened.' } });
      notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
    }
  }
`;

async function codexMention(folder: string, scenario: object) {
  return mention(folder, 'Codex', ({ hostFile }) => {
    const mock = join(folder, 'app-server.mjs'), calls = join(folder, 'calls.jsonl');
    writeFileSync(mock, codexFake(hostFile, calls, scenario));
    return codexAgent(folder, process.execPath, [mock], boardTools, () => ({ model: 'gpt-6.1-terra', effort: 'low', fast: true }));
  }, 'shorten this');
}

test('a Codex mention leaves a complete record', async () => {
  const folder = await project('Codex record '); folders.push(folder);
  const { record, file, text } = await codexMention(folder, {});
  expect(file).toMatch(/-codex-ask\.json$/);
  expect(record).toMatchObject({
    version: 1, agent: 'Codex', product: 'Codex', taskId: 'ask',
    settings: {
      asked: { model: 'gpt-6.1-terra', effort: 'low', fast: true },
      applied: { model: 'gpt-6.1-terra', effort: 'low', speed: 'priority', approvalPolicy: 'on-request', sandbox: 'workspaceWrite' },
    },
    usage: { inputTokens: 38252, cacheReadTokens: 13696, cacheWriteTokens: 5, outputTokens: 63, reasoningTokens: 12, contextWindow: 475000 },
    rateLimits: [
      { window: 'primary', usedPercent: 25, windowMinutes: 300, resetsAt: '2026-12-10T20:07:03.000Z' },
      { window: 'secondary', usedPercent: 4, windowMinutes: 10080, resetsAt: '2026-12-17T15:07:03.000Z' },
    ],
    boardCalls: [
      { tool: 'board_outline', argChars: 2, status: 200 },
      { tool: 'read_guide', argChars: 26, status: 200 },
    ],
    // The board tool is the host's to record; Codex's own shell and file changes are what only Codex can tell.
    nativeTools: [{ name: 'shell', detail: 'cat .frames/guides/skills/images/SKILL.md' }, { name: 'fileChange', detail: '~\\proj\\notes.md' }],
    toolSearches: 0,
    guides: ['large-documents', 'images'],
    approvals: [],
    outcome: { status: 'completed', explanationChars: 10 },
  });
  const { times } = record as { times: Record<string, string> };
  expect(Object.keys(times)).toEqual(['queued', 'started', 'process', 'firstOutput', 'ended']);
  expect(text).not.toContain('SECRET DOCUMENT TEXT');
});

test('a Codex usage limit is recorded with the reset time Codex gave', async () => {
  const folder = await project('Codex limit record '); folders.push(folder);
  const { record, answer } = await codexMention(folder, { limit: true });
  expect(answer).toBe('Codex usage limit reached, resets 10 Dec 08:50');
  expect(record['outcome']).toEqual({
    status: 'failed', code: 'runtime_error', explanationChars: 46,
    agentError: { category: 'usageLimitExceeded', messageChars: 65, message: 'You’ve hit your usage limit. Try again at Dec 10th, 2026 8:50 AM.' },
  });
  expect(record['rateLimits'][0]).toMatchObject({ window: 'primary', usedPercent: 25 });
});

test('a Codex approval stop records what Codex tried to run', async () => {
  const folder = await project('Codex approval record '); folders.push(folder);
  const { record } = await codexMention(folder, { approval: true });
  expect(record['approvals']).toEqual([{ decision: 'stopped', tool: 'item/commandExecution/requestApproval', attempt: 'to run `git push origin main`' }]);
  expect(record['outcome']).toMatchObject({ status: 'failed', code: 'permission_required' });
});

test('Codex token usage on a resumed thread counts this turn only', async () => {
  const folder = await project('Codex resumed usage '); folders.push(folder);
  const mock = join(folder, 'app-server.mjs');
  writeFileSync(mock, `
    import { createInterface } from 'node:readline';
    const send = message => console.log(JSON.stringify(message));
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method } = JSON.parse(line);
      if (method === 'initialize') send({ id, result: {} });
      if (method === 'thread/start') send({ id, result: { thread: { id: 'thread-1' } } });
      if (method === 'turn/start') {
        send({ id, result: { turn: { id: 'turn-1' } } });
        const params = { threadId: 'thread-1', turnId: 'turn-1' };
        send({ method: 'thread/tokenUsage/updated', params: { ...params, tokenUsage: { total: { inputTokens: 1500, cachedInputTokens: 1000, cacheWriteInputTokens: 0, outputTokens: 70, reasoningOutputTokens: 10 } } } });
        send({ method: 'item/completed', params: { ...params, item: { type: 'agentMessage', text: 'Done.' } } });
        send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
      }
    }
  `);
  const reported: Usage[] = [];
  const before = { inputTokens: 1000, cachedInputTokens: 600, cacheWriteInputTokens: 0, outputTokens: 50, reasoningOutputTokens: 4 };
  const result = await runCodexTurn({ executable: process.execPath, prefix: [mock], cwd: folder, prompt: 'hi', usageBefore: before, run: { ...noRun, usage: usage => { reported.push(usage); } } });
  expect(reported).toEqual([{ inputTokens: 500, cacheReadTokens: 400, cacheWriteTokens: 0, outputTokens: 20, reasoningTokens: 6, contextWindow: undefined }]);
  // The thread's own totals come back, for the next turn on the same thread to start from.
  expect(result).toEqual({ threadId: 'thread-1', reply: 'Done.', tokens: { inputTokens: 1500, cachedInputTokens: 1000, cacheWriteInputTokens: 0, outputTokens: 70, reasoningOutputTokens: 10 } });
});


test('a system-rules mention records characters from both the system instructions and user message', async () => {
  const folder = await project('System rules record '); folders.push(folder);
  const seen = join(folder, 'prompt-size.json');
  const { record } = await mention(folder, 'Claude Code', () => {
    const mock = join(folder, 'claude.mjs');
    writeFileSync(mock, `
      import { writeFileSync } from 'node:fs';
      let prompt = '';
      for await (const chunk of process.stdin) prompt += chunk;
      const args = process.argv.slice(2);
      const system = args[args.indexOf('--append-system-prompt') + 1];
      writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ userChars: prompt.length, systemChars: system.length }));
      console.log(JSON.stringify({ type: 'result', session_id: args[args.indexOf('--session-id') + 1], is_error: false, result: 'Done.' }));
    `);
    return claudeCodeAgent(folder, process.execPath, [mock], boardTools, undefined, undefined, undefined, 'system');
  });
  const { userChars, systemChars } = JSON.parse(await readFile(seen, 'utf8'));
  expect(systemChars).toBeGreaterThan(1000);
  expect(record['request'].instructionChars + record['request'].contextChars).toBe(userChars + systemChars);
});
