import { readFile, writeFile } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import type { AgentOutcome } from '../src/server/agent-sessions';
import { runtimeSession, type TurnResult } from '../src/server/agent-runtime-session';
import { MENTION_TIMEOUT_MS, type FramesMcpCommand } from '../src/server/mention-prompt';
import { must, cleanup, project  } from './helpers';

vi.mock('node:fs/promises', { spy: true });

const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };
const fixture = { name: 'frames-fake-smoke.md', content: '# FRAMES fake smoke', writePrompt: 'Write the fake smoke file.' };
const mention = {
  request: { taskId: 'ask', text: '@Fake what is missing?', from: 'Guest', agent: 'Fake' },
  board: { title: 'Launch', revision: 3 },
  origin: null,
};

/** The session never calls board tools itself: the agent reaches them through `frames mcp`. */
const context = { requestId: 'save', taskId: 'ask', call: () => { throw new Error('Unexpected board tool call.'); } };

type Call = { prompt: string; boardTools?: FramesMcpCommand | undefined; timeoutMs?: number | undefined };

/** A session whose agent answers each turn from `replies`, in order. */
function fakeSession(folder: string, replies: TurnResult[], options: { mcpCommand?: FramesMcpCommand | null } = {}) {
  const calls: Call[] = [];
  const session = runtimeSession({
    label: 'Fake', name: 'Fake Agent', project: folder, fixture,
    mcpCommand: options.mcpCommand === null ? undefined : options.mcpCommand ?? boardTools,
    turn: async (prompt, tools, timeoutMs) => {
      calls.push({ prompt, boardTools: tools, timeoutMs });
      const next = replies.shift();
      if (!next) throw new Error('The fake agent has no more replies.');
      return next;
    },
  });
  return { calls, run: (payload: unknown) => session.run(payload, context) };
}

const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });
const reply = (text: string, denied = false) => ({ reply: text, denied });

test('a failed mention keeps the usage window reset as an instant for each viewer', () => inProject(async folder => {
  const session = runtimeSession({ label: 'Codex', name: 'Codex', project: folder, fixture, mcpCommand: boardTools,
    turn: async (_prompt, _tools, _timeout, run) => {
      run.rateLimits([{ window: 'primary', usedPercent: 100, resetsAt: 1796914200 }]);
      run.agentError({ category: 'usageLimitExceeded', message: 'Usage exhausted.' });
      return failed('runtime_error', 'Could not complete.');
    },
  });
  expect(await session.run(mention, context)).toEqual(failed('runtime_error', 'Codex usage limit reached, resets 2026-12-10T14:50:00.000Z'));
}));

test('an unknown agent error keeps a short reason without its stack or host paths', () => inProject(async folder => {
  const session = runtimeSession({ label: 'Claude Code', name: 'Claude Code', project: folder, fixture, mcpCommand: boardTools,
    turn: async (_prompt, _tools, _timeout, run) => {
      run.agentError({ message: 'Connection closed at C:\\private\\agent.js\n    at run (C:\\private\\agent.js:42:1)' });
      return failed('runtime_error', 'Could not complete.');
    },
  });
  expect(await session.run(mention, context)).toEqual(failed('runtime_error', 'Claude Code could not complete the request: Connection closed at [path]'));
}));

test('a rate limit is distinguished from exhausted usage, and Unix diagnostics stay private', () => inProject(async folder => {
  const session = runtimeSession({ label: 'Claude Code', name: 'Claude Code', project: folder, fixture, mcpCommand: boardTools,
    turn: async (_prompt, _tools, _timeout, run) => {
      run.agentError({ status: 429, message: 'Too many requests at /opt/agent/runtime.js\n    at run (/opt/agent/runtime.js:42:1)' });
      return failed('runtime_error', 'Could not complete.');
    },
  });
  expect(await session.run(mention, context)).toEqual(failed('runtime_error', 'Claude Code rate limit reached: Too many requests at [path]'));
}));

test.each(['lstat', 'readFile'] as const)('the write smoke test propagates %s errors from checking the written file', operation => inProject(async folder => {
  const error = Object.assign(new Error('Access denied to smoke fixture.'), { code: 'EACCES' });
  const session = runtimeSession({
    label: 'Fake', name: 'Fake Agent', project: folder, fixture,
    turn: async () => {
      await writeFile(join(folder, fixture.name), fixture.content + '\n');
      vi.mocked(fs[operation]).mockRejectedValueOnce(error);
      return reply('Done.');
    },
  });
  try {
    await expect(session.run({ scenario: 'write' }, context)).rejects.toBe(error);
  } finally { vi.restoreAllMocks(); }
}));

async function inProject(run: (folder: string) => Promise<void>) {
  const folder = await project('Runtime session ');
  try { await run(folder); } finally { await cleanup(folder); }
}

test('a mention runs one turn with the board tools for this agent and the mention timeout', () => inProject(async folder => {
  const agent = fakeSession(folder, [reply('The rollback plan is missing.')]);
  expect(await agent.run(mention)).toEqual({ status: 'completed', explanation: 'The rollback plan is missing.' });
  expect(agent.calls).toHaveLength(1);
  expect(must(agent.calls[0], 'agent.calls[0]').boardTools).toEqual({ command: 'node', args: [...boardTools.args, '--name', 'Fake Agent'] });
  expect(must(agent.calls[0], 'agent.calls[0]').timeoutMs).toBe(MENTION_TIMEOUT_MS);
  expect(must(agent.calls[0], 'agent.calls[0]').prompt).toContain('@Fake what is missing?');
  expect(must(agent.calls[0], 'agent.calls[0]').prompt).toContain('"taskId":"ask"');
}));

test('a mention fails as unavailable without board tools, before starting a turn', () => inProject(async folder => {
  const agent = fakeSession(folder, [], { mcpCommand: null });
  expect(await agent.run(mention)).toEqual(failed('capability_unavailable', 'FRAMES board tools are not configured for Fake Agent.'));
  expect(agent.calls).toHaveLength(0);
}));

test('a refused tool request fails the mention and keeps what the agent said', () => inProject(async folder => {
  const agent = fakeSession(folder, [reply('Here is the summary. I could not save the file.', true), reply('', true)]);
  expect(await agent.run(mention)).toEqual(failed('permission_denied', 'Here is the summary. I could not save the file.\n\nFake Agent denied a tool request.'));
  expect(await agent.run(mention)).toEqual(failed('permission_denied', 'Fake Agent denied a tool request.'));
}));

test('a mention that ends without a reply fails instead of completing', () => inProject(async folder => {
  const agent = fakeSession(folder, [reply('')]);
  expect(await agent.run(mention)).toEqual(failed('runtime_error', 'Fake Agent finished without a reply.'));
}));

test('a failed turn is the mention outcome', () => inProject(async folder => {
  const timeout = failed('runtime_timeout', 'Fake did not finish in time.');
  expect(await fakeSession(folder, [timeout]).run(mention)).toEqual(timeout);
}));

test.each([{}, { scenario: 'deploy' }, { scenario: 'discussion', sessionId: 'saved' }, 'discussion'])('an unsupported smoke test %j fails before starting a turn', payload => inProject(async folder => {
  const agent = fakeSession(folder, []);
  expect(await agent.run(payload)).toEqual(failed('capability_unavailable', 'Choose a supported Fake Agent smoke test.'));
  expect(agent.calls).toHaveLength(0);
}));

test('the discussion smoke test asks for a token that the resume test must recall in the same session', () => inProject(async folder => {
  const agent = fakeSession(folder, [reply('FRAME-a1B2c3D4'), reply('FRAME-a1B2c3D4'), reply('No previous token.')]);
  expect(await agent.run({ scenario: 'discussion' })).toEqual({ status: 'completed', explanation: 'FRAME-a1B2c3D4' });
  expect(await agent.run({ scenario: 'resume' })).toEqual({ status: 'completed', explanation: 'FRAME-a1B2c3D4' });
  expect(await agent.run({ scenario: 'resume' })).toEqual(failed('unexpected_reply', 'Fake Agent did not recall the previous discussion token.'));
  expect(agent.calls.map(call => call.prompt)).toEqual([
    expect.stringContaining('invent a token consisting of FRAME- followed by exactly eight'),
    expect.stringContaining('Reply with only the FRAME token you gave'),
    expect.stringContaining('Reply with only the FRAME token you gave'),
  ]);
  // Smoke tests never receive the board tools.
  expect(agent.calls.every(call => call.boardTools === undefined && call.timeoutMs === undefined)).toBe(true);
}));

test('a discussion reply that is not a token fails and leaves resume unavailable', () => inProject(async folder => {
  const agent = fakeSession(folder, [reply('FRAME-short')]);
  expect(await agent.run({ scenario: 'discussion' })).toEqual(failed('unexpected_reply', 'Fake Agent did not reply with a discussion token.'));
  expect(await agent.run({ scenario: 'resume' })).toEqual(failed('session_unavailable', 'Run the Fake Agent discussion test first.'));
  expect(agent.calls).toHaveLength(1);
}));

test('a session lost on any turn forgets the discussion token', () => inProject(async folder => {
  const lost = failed('session_unavailable', 'Fake could not resume the board session.');
  const agent = fakeSession(folder, [reply('FRAME-a1B2c3D4'), lost]);
  await agent.run({ scenario: 'discussion' });
  expect(await agent.run(mention)).toEqual(lost);
  expect(await agent.run({ scenario: 'resume' })).toEqual(failed('session_unavailable', 'Run the Fake Agent discussion test first.'));
}));

test('a refused tool request fails a smoke test', () => inProject(async folder => {
  expect(await fakeSession(folder, [reply('FRAME-a1B2c3D4', true)]).run({ scenario: 'discussion' }))
    .toEqual(failed('permission_denied', 'Fake Agent denied a tool request.'));
}));

test('the write smoke test asks the agent to create the fixture and checks it on disk', () => inProject(async folder => {
  const path = join(folder, fixture.name);
  const agent = fakeSession(folder, []);
  const session = runtimeSession({
    label: 'Fake', name: 'Fake Agent', project: folder, fixture, mcpCommand: boardTools,
    turn: async prompt => {
      agent.calls.push({ prompt });
      await writeFile(path, fixture.content + '\r\n');
      return reply('Done.');
    },
  });
  expect(await session.run({ scenario: 'write' }, context)).toEqual({ status: 'completed', explanation: 'Created frames-fake-smoke.md.' });
  expect(agent.calls).toEqual([{ prompt: fixture.writePrompt }]);
  expect(await readFile(path, 'utf8')).toBe(fixture.content + '\r\n');
  // The file is there now, so a second run refuses to start.
  expect(await session.run({ scenario: 'write' }, context)).toEqual(failed('fixture_exists', 'The smoke test file already exists.'));
  expect(agent.calls).toHaveLength(1);
}));

test.each([
  ['no file', undefined],
  ['other content', '# Something else\n'],
])('the write smoke test fails when the agent leaves %s', (_, content) => inProject(async folder => {
  const session = runtimeSession({
    label: 'Fake', name: 'Fake Agent', project: folder, fixture,
    turn: async () => {
      if (content !== undefined) await writeFile(join(folder, fixture.name), content);
      return reply('Done.');
    },
  });
  expect(await session.run({ scenario: 'write' }, context)).toEqual(failed('write_not_completed', 'Fake Agent did not create the expected smoke test file.'));
}));
