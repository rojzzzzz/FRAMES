import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { codexAgent } from '../src/server/codex';
import { cleanup, project } from './helpers';

const binding = { boardId: 'board', agentId: 'agent', name: 'Codex' };
const context = { requestId: 'save', taskId: 'ask', call: () => { throw new Error('Unexpected board tool call.'); } };

test('a missing Codex runtime fails as unavailable', async () => {
  const folder = await project();
  try {
    const session = await codexAgent(folder, join(folder, 'missing-codex.exe')).open(binding);
    expect(await session.run({ scenario: 'discussion' }, context)).toEqual({
      status: 'failed', code: 'runtime_unavailable', explanation: 'Install Codex and make codex available on the host PATH.',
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
        if (method === 'thread/start' && Object.keys(params).join() === 'cwd') {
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
