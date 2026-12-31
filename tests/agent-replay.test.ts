import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { cleanup, project } from './helpers';

// Recorded agent output, replayed through each adapter as a fake process. See the `source` of each fixture for where it came from.
const replays = fileURLToPath(new URL('./fixtures/agent-replays/', import.meta.url));
const tools = { command: 'frames', args: ['mcp'] };
const mention = {
  request: { id: 'm1', taskId: 't1', discussionId: 'd1', text: 'When does the launch ship?', from: 'Ana', agent: 'Agent' },
  origin: null, selection: { items: [], omitted: [] }, attachments: { items: [], omitted: [] }, board: { title: 'Launch', revision: 1, hint: '' },
};
// The recordings are of the host's own requests; a guest's asks Codex for its config first.
const context = { requestId: 'm1', taskId: 't1', requester: 'host' as const, call: () => { throw new Error('Unexpected board tool call.'); } };

async function ask(open: (folder: string) => ReturnType<typeof claudeCodeAgent>, name: string) {
  const folder = await project();
  try {
    const session = await open(folder).open({ boardId: 'board', agentId: 'agent', name });
    return await session.run({ ...mention, request: { ...mention.request, agent: name } }, context);
  } finally { await cleanup(folder); }
}
const claude = (fixture: string, name = 'Claude Code') => ask(folder => claudeCodeAgent(folder, process.execPath, [join(replays, 'claude-replay.mjs'), join(replays, 'claude', fixture + '.json')], tools), name);
const codex = (fixture: string, name = 'Codex') => ask(folder => codexAgent(folder, process.execPath, [join(replays, 'codex-replay.mjs'), join(replays, 'codex', fixture + '.json')], tools), name);

const failed = (code: string, explanation: string) => ({ status: 'failed', code, explanation });
const claudeStopped = failed('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
const codexStopped = failed('runtime_error', 'Codex could not complete the request. Check the host CLI and sign-in.');

test('renamed agents are named in failures and interrupted turns', async () => {
  expect(await claude('permission-denied', 'Claude')).toEqual(failed('permission_denied', 'I could not create the file.\n\nClaude denied a tool request.'));
  expect(await claude('malformed', 'Claude')).toEqual(failed('runtime_error', 'Claude did not return a result for this session. Check the host CLI and sign-in.'));
  expect(await codex('usage-limit', 'Chatgpt')).toEqual(failed('runtime_error', 'Chatgpt usage limit reached, resets 10 Dec 08:50'));
  expect(await codex('interrupted', 'Chatgpt')).toEqual({ status: 'interrupted', explanation: 'Chatgpt was interrupted.' });
});

describe('Claude Code replays', () => {
  test('a recorded result becomes the reply', async () => {
    expect(await claude('pong')).toEqual({ status: 'completed', explanation: 'pong' });
  });
  test('a refused tool request keeps the reply and says the tool was denied', async () => {
    expect(await claude('permission-denied')).toEqual(failed('permission_denied', 'I could not create the file.\n\nClaude Code denied a tool request.'));
  });
  test('a usage limit and a sign-in failure retain the reported reason', async () => {
    expect(await claude('usage-limit')).toEqual(failed('runtime_error', "Claude Code usage limit reached: You've hit your limit \u00b7 resets 3pm"));
    expect(await claude('auth-failure')).toEqual(failed('runtime_error', 'Claude Code API error 401: Invalid API key \u00b7 Please run /login'));
  });
  test('a result flagged as an error fails the request even when the CLI exits 0, and a failing exit fails a result that reads as success', async () => {
    expect(await claude('is-error-exit-zero')).toEqual(failed('runtime_error', 'Claude Code API error 401: Invalid API key \u00b7 Please run /login'));
    expect(await claude('exit-one-ok-body')).toEqual(claudeStopped);
  });
  test('a cut-off result and a startup failure without JSON say no result came back', async () => {
    const none = failed('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
    expect(await claude('malformed')).toEqual(none);
    expect(await claude('not-signed-in-text')).toEqual(failed('runtime_error', 'Claude Code could not complete the request: Error: not logged in. Run claude and use /login.'));
  });
});

describe('Codex replays', () => {
  test('the final answer is the reply and commentary is left out', async () => {
    expect(await codex('reply')).toEqual({ status: 'completed', explanation: 'The launch ships on 14 March.' });
  });
  test('a usage limit and a sign-in failure stop the request with the sign-in advice', async () => {
    expect(await codex('usage-limit')).toEqual(failed('runtime_error', 'Codex usage limit reached, resets 10 Dec 08:50'));
    expect(await codex('auth-failure')).toEqual(failed('runtime_error', 'Codex could not complete the request: Your access token could not be refreshed. Please log out and sign in again.'));
  });
  test('a retried error notification does not stop a turn that then completes', async () => {
    expect(await codex('retried-error')).toEqual({ status: 'completed', explanation: 'The launch ships on 14 March.' });
  });
  test('a malformed line stops the request', async () => {
    expect(await codex('malformed-line')).toEqual(codexStopped);
  });
  test('an approval request stops the task and names the command', async () => {
    expect(await codex('approval-request')).toEqual(failed('permission_required', 'Codex requested approval to run `git push origin main`. The agent task stopped.'));
  });
  test('an interrupted turn is reported as interrupted', async () => {
    expect(await codex('interrupted')).toEqual({ status: 'interrupted', explanation: 'Codex was interrupted.' });
  });
});
