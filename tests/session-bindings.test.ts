import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { cleanup, must, project } from './helpers';

const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };
const claude = { boardId: 'board', agentId: 'agent-claude', name: 'Claude Code' };
const codex = { boardId: 'board', agentId: 'agent-codex', name: 'Codex' };
const context = { requestId: 'save', taskId: 'ask', requester: 'host' as const, call: () => { throw new Error('Unexpected board tool call.'); } };
const lines = async (file: string) => (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, any>);

/** A Claude Code that logs how it was started and, like the real one, can resume only the sessions it has seen. */
const claudeMock = (log: string, known = '') => `
  import { appendFileSync, existsSync } from 'node:fs';
  for await (const chunk of process.stdin) void chunk;
  const args = process.argv.slice(2), resume = args.indexOf('--resume') >= 0;
  const session = args[args.indexOf(resume ? '--resume' : '--session-id') + 1];
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ resume, session }) + String.fromCharCode(10));
  if (resume && ${JSON.stringify(known)} !== session) { console.error('No conversation found with session ID: ' + session); process.exit(1); }
  console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'FRAME-abcd1234', permission_denials: [] }));
`;

test('a restarted host resumes the Claude Code session it had for the board, by its native session ID', async () => {
  const folder = await project('Claude binding ');
  try {
    const log = join(folder, 'claude.jsonl'), mock = join(folder, 'claude.mjs');
    await writeFile(mock, claudeMock(log));
    const before = await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude);
    expect(await before.run({ scenario: 'discussion' }, context)).toMatchObject({ status: 'completed' });
    const [first] = await lines(log);
    // The next host is a new process with a new adapter: only the project folder connects them.
    await writeFile(mock, claudeMock(log, must(first, 'first')['session']));
    const after = await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude);
    expect(await after.run({ scenario: 'discussion' }, context)).toMatchObject({ status: 'completed' });
    expect(await lines(log)).toEqual([{ resume: false, session: first!['session'] }, { resume: true, session: first!['session'] }]);
  } finally { await cleanup(folder); }
});

test('a Claude Code session the agent no longer has is reported once and replaced, not retried silently', async () => {
  const folder = await project('Claude lost session ');
  try {
    const log = join(folder, 'claude.jsonl'), mock = join(folder, 'claude.mjs');
    await writeFile(mock, claudeMock(log));
    await (await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude)).run({ scenario: 'discussion' }, context);
    // Claude Code's own session data is gone: it knows no session.
    const lost = await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude);
    expect(await lost.run({ scenario: 'discussion' }, context)).toMatchObject({ status: 'failed', code: 'session_unavailable' });
    const next = await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude);
    expect(await next.run({ scenario: 'discussion' }, context)).toMatchObject({ status: 'completed' });
    expect((await lines(log)).map(call => call['resume'])).toEqual([false, true, false]);
  } finally { await cleanup(folder); }
});

test('a restarted host resumes the Codex thread it had for the board, and keeps the bindings of the agents apart', async () => {
  const folder = await project('Codex binding ');
  try {
    const log = join(folder, 'codex.jsonl'), mock = join(folder, 'app-server.mjs');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' || method === 'thread/resume') {
          appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, threadId: params.threadId }) + String.fromCharCode(10));
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'FRAME-abcd1234' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const run = async (binding: typeof codex) => (await codexAgent(folder, process.execPath, [mock], boardTools).open(binding)).run({ scenario: 'discussion' }, context);
    expect(await run(codex)).toMatchObject({ status: 'completed' });
    expect(await run(codex)).toMatchObject({ status: 'completed' });
    // Another agent on the same board has no thread of its own yet, whatever Codex's is.
    expect(await run({ ...codex, agentId: 'agent-other', name: 'Reviewer' })).toMatchObject({ status: 'completed' });
    expect(await lines(log)).toEqual([
      { method: 'thread/start' }, { method: 'thread/resume', threadId: 'dedicated' }, { method: 'thread/start' },
    ]);
  } finally { await cleanup(folder); }
});

test('the saved bindings hold native session IDs only: no request text, no credentials', async () => {
  const folder = await project('Binding contents ');
  try {
    const log = join(folder, 'claude.jsonl'), mock = join(folder, 'claude.mjs');
    await writeFile(mock, claudeMock(log));
    await (await claudeCodeAgent(folder, process.execPath, [mock], boardTools).open(claude)).run({ scenario: 'discussion' }, context);
    const [call] = await lines(log);
    const saved = JSON.parse(await readFile(join(folder, '.frames', 'recovery', 'sessions.json'), 'utf8'));
    expect(saved).toEqual({ version: 1, bindings: { 'agent-claude:host': { product: 'Claude Code', id: must(call, 'call')['session'], policy: '' } } });
  } finally { await cleanup(folder); }
});
