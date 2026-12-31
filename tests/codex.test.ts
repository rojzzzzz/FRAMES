import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { codexAgent } from '../src/server/codex';
import { codexModels, codexSandboxProblem } from '../src/server/codex-app-server';
import { cleanup, project } from './helpers';

const binding = { boardId: 'board', agentId: 'agent', name: 'Codex' };
const context = { requestId: 'save', taskId: 'ask', requester: 'host' as const, call: () => { throw new Error('Unexpected board tool call.'); } };

test('Codex stops an oversized App Server line even before the newline arrives', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'app-server.mjs');
    await writeFile(mock, `
      process.stdin.resume();
      const chunk = 'é'.repeat(32 * 1024);
      for (let i = 0; i < 35 * 16; i++) process.stdout.write(chunk);
    `);
    const session = await codexAgent(folder, process.execPath, [mock]).open(binding);
    expect(await session.run({ scenario: 'discussion' }, context)).toEqual({
      status: 'failed', code: 'runtime_error', explanation: 'Codex sent a message larger than the App Server line limit. Try a smaller image or a shorter reply.',
    });
  } finally { await cleanup(folder); }
});

test('a missing Codex runtime fails as unavailable', async () => {
  const folder = await project();
  try {
    const session = await codexAgent(folder, join(folder, 'missing-codex.exe')).open({ ...binding, name: 'Chatgpt' });
    expect(await session.run({ scenario: 'discussion' }, context)).toEqual({
      status: 'failed', code: 'runtime_unavailable', explanation: 'Chatgpt could not start. Install Codex and make codex available on the host PATH.',
    });
  } finally { await cleanup(folder); }
});

test('a Codex approval request stops the smoke test, which runs without board tools', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'app-server.mjs');
    await writeFile(mock, `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' && Object.keys(params).join() === 'cwd,approvalPolicy') {
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start' && params.threadId === 'dedicated'
          && Object.keys(params).sort().join() === 'input,threadId') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ id: 99, method: 'item/fileChange/requestApproval', params: {} });
        }
      }
    `);
    const session = await codexAgent(folder, process.execPath, [mock]).open(binding);
    expect(await session.run({ scenario: 'write' }, context)).toEqual({
      status: 'failed', code: 'permission_required', explanation: 'Codex requested approval. The agent task stopped.',
    });
  } finally { await cleanup(folder); }
});

test('Codex starts and resumes its thread with approvalPolicy never, so a denied command ends the turn instead of waiting', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' || method === 'thread/resume') {
          appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, approvalPolicy: params.approvalPolicy }) + String.fromCharCode(10));
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'FRAME-abcd1234' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const session = await codexAgent(folder, process.execPath, [mock]).open(binding);
    await session.run({ scenario: 'discussion' }, context);
    await session.run({ scenario: 'discussion' }, context);
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(calls).toEqual([{ method: 'thread/start', approvalPolicy: 'never' }, { method: 'thread/resume', approvalPolicy: 'never' }]);
  } finally { await cleanup(folder); }
});

test('a stopped approval names the command Codex tried to run', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'app-server.mjs');
    await writeFile(mock, `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start') send({ id, result: { thread: { id: 'dedicated' } } });
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ id: 99, method: 'item/commandExecution/requestApproval', params: { command: 'git push origin main', cwd: '/work' } });
        }
      }
    `);
    const session = await codexAgent(folder, process.execPath, [mock]).open(binding);
    expect(await session.run({ scenario: 'write' }, context)).toEqual({
      status: 'failed', code: 'permission_required', explanation: 'Codex requested approval to run `git push origin main`. The agent task stopped.',
    });
  } finally { await cleanup(folder); }
});

test('the sandbox check passes when Codex runs a command in its sandbox, and names the cause and fix when it cannot', async () => {
  const folder = await project();
  try {
    const mock = (name: string, body: string) => writeFile(join(folder, name), body).then(() => join(folder, name));
    const ok = await mock('ok.mjs', `if (process.argv[2] !== 'sandbox') process.exit(2);`);
    const longPath = await mock('long.mjs', `console.error('windows sandbox failed: orchestrator_helper_launch_failed: helper=C:\long\codex-windows-sandbox-setup.exe, error=The system cannot find the path specified. (os error 3)'); process.exit(1);`);
    const other = await mock('other.mjs', `console.error('boom'); process.exit(1);`);
    const hang = await mock('hang.mjs', `setInterval(() => {}, 1000);`);
    const check = (script: string, extra = {}) => codexSandboxProblem({ executable: process.execPath, prefix: [script], cwd: folder, platform: 'win32', log: () => {}, ...extra });

    expect(await check(ok)).toBeUndefined();
    expect(await check(longPath)).toBe(String.raw`Codex’s sandbox cannot start because its install path is too long. Reinstall Codex at a shorter path: npm config set prefix C:\tools\npm`); // String.raw keeps the backslashes: the host must see C:\tools\npm, not a tab and a line break
    const logged: string[] = [];
    expect(await check(other, { log: (text: string) => logged.push(text) })).toBe('Codex’s sandbox cannot start. Reinstall Codex.');
    expect(await check(other, { name: 'Chatgpt' })).toBe('Chatgpt’s sandbox cannot start. Reinstall Codex.');
    expect(logged.join()).toContain('boom');
    expect(await check(hang, { timeoutMs: 300 })).toBe('Codex’s sandbox did not answer in time.');
    expect(await codexSandboxProblem({ executable: join(folder, 'missing.exe'), cwd: folder, platform: 'win32', log: () => {} })).toBeUndefined();
    expect(await check(longPath, { platform: 'linux' })).toBeUndefined();
  } finally { await cleanup(folder); }
});

test('lists the models the installed Codex offers, leaving out hidden ones, and none when Codex is missing', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'app-server.mjs');
    await writeFile(mock, `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'model/list') send({ id, result: { data: [
          { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', hidden: false, isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], serviceTiers: [{ id: 'priority', name: 'Fast' }] },
          { id: 'gpt-reserve', model: 'gpt-reserve', displayName: 'GPT-Reserve', hidden: true },
          { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'GPT-6-Luna', hidden: false },
        ], nextCursor: null } });
      }
    `);
    expect(await codexModels({ executable: process.execPath, prefix: [mock], cwd: folder })).toEqual([
      { id: 'default', label: 'Default', efforts: ['low', 'high'], fast: true },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'high'], fast: true }, { id: 'gpt-6-luna', label: 'GPT-6-Luna' },
    ]);
    expect(await codexModels({ executable: join(folder, 'missing-codex.exe'), cwd: folder })).toEqual([]);
  } finally { await cleanup(folder); }
});
