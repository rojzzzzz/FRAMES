import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { debatePrompt, type DebatePayload } from '../src/server/debate-prompt';
import { mentionPrompt } from '../src/server/mention-prompt';
import type { MentionPayload } from '../src/server/mention-context';
import { cleanup, project } from './helpers';
import type { ConnectorUse } from '../src/domain/connectors';

const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };
const binding = { boardId: 'board', agentId: 'agent', name: 'Claude Code' };
const callTool = () => { throw new Error('Unexpected board tool call.'); };
const payload = {
  request: { agent: 'Claude Code', from: 'Ana', text: 'Look up the release notes', taskId: 'ask', id: 'ask', discussionId: 'thread', messageId: 'ask' },
  board: { id: 'board', title: 'Launch', revision: 1, hint: '' }, origin: null, selection: [], attachments: [], priorObjects: [],
} as unknown as MentionPayload;

/** A stand-in for Claude Code that keeps the arguments and prompt of each run, one JSON line per run. */
async function claudeRuns(folder: string, requests: { requester: 'host' | 'guest'; web?: boolean }[], denyPowerShell?: boolean) {
  const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-runs.jsonl');
  await writeFile(mock, `
    import { appendFileSync } from 'node:fs';
    let prompt = '';
    for await (const chunk of process.stdin) prompt += chunk;
    const args = process.argv.slice(2);
    appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt }) + '\\n');
    const session = args[Math.max(args.indexOf('--session-id'), args.indexOf('--resume')) + 1];
    console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'ok', permission_denials: [] }));
  `);
  const session = await claudeCodeAgent(folder, process.execPath, [mock], boardTools, undefined, undefined, undefined, undefined, denyPowerShell).open(binding);
  for (const request of requests) await session.run(payload, { requestId: 'save', taskId: 'ask', call: callTool, ...request });
  return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { args: string[]; prompt: string });
}
const list = (args: string[], flag: string) => args[args.indexOf(flag) + 1]!.split(',');

/** What would reach the web, run a command, or change a file that later loads a hook or turns the switch on. */
const offlineDenied = ['WebSearch', 'WebFetch', 'Bash', 'PowerShell', 'Monitor', 'Edit', 'Write', 'NotebookEdit', 'SavePlugin', 'EnterWorktree'];

test('Claude Code runs a guest request with no web tools, no shell and no way to write files, and the host request as before', async () => {
  const folder = await project('Claude guest web ');
  try {
    const [guest, host] = await claudeRuns(folder, [{ requester: 'guest' }, { requester: 'host' }]);
    expect(list(guest!.args, '--allowedTools')).toEqual(['mcp__frames']);
    expect(list(guest!.args, '--disallowedTools')).toEqual(expect.arrayContaining(offlineDenied));
    expect(list(host!.args, '--allowedTools')).toEqual(['mcp__frames', 'WebSearch', 'WebFetch']);
    for (const tool of offlineDenied) expect(list(host!.args, '--disallowedTools')).not.toContain(tool);
    // Only these built-in tools exist for the guest's request, so one Claude Code adds later stays off.
    expect(list(guest!.args, '--tools')).toEqual(['Read', 'Glob', 'Grep', 'Skill', 'ToolSearch']);
    expect(host!.args).not.toContain('--tools');
  } finally { await cleanup(folder); }
});

const resumed = (args: string[]) => args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'new';

test('a guest request without the web never resumes the host’s Claude Code session, and each keeps its own', async () => {
  const folder = await project('Claude web sessions ');
  try {
    const runs = await claudeRuns(folder, [{ requester: 'host' }, { requester: 'guest' }, { requester: 'host' }, { requester: 'guest' }]);
    const hostSession = runs[0]!.args[runs[0]!.args.indexOf('--session-id') + 1], guestSession = runs[1]!.args[runs[1]!.args.indexOf('--session-id') + 1];
    expect(hostSession).not.toBe(guestSession);
    expect(runs.map(run => resumed(run.args))).toEqual(['new', 'new', hostSession, guestSession]);
    // A restarted host reconnects each to its own.
    const after = await claudeRuns(folder, [{ requester: 'guest' }, { requester: 'host' }]);
    expect(after.slice(-2).map(run => resumed(run.args))).toEqual([guestSession, hostSession]);
  } finally { await cleanup(folder); }
});

test('a guest with the web keeps a session apart from the host’s and from guests without it', async () => {
  const folder = await project('Claude guest sessions ');
  try {
    const runs = await claudeRuns(folder, [{ requester: 'host' }, { requester: 'guest', web: true }, { requester: 'host' }, { requester: 'guest' }, { requester: 'guest', web: true }]);
    const started = (index: number) => runs[index]!.args[runs[index]!.args.indexOf('--session-id') + 1];
    expect(new Set([started(0), started(1), started(3)]).size).toBe(3);
    expect(runs.map(run => resumed(run.args))).toEqual(['new', 'new', started(0), 'new', started(1)]);
  } finally { await cleanup(folder); }
});

test('the host does not resume a session kept before guests had their own, which may hold a guest’s words', async () => {
  const folder = await project('Claude old session ');
  try {
    await mkdir(join(folder, '.frames', 'recovery'), { recursive: true });
    const bindings = { agent: { product: 'Claude Code', id: '00000000-0000-4000-8000-000000000000', policy: '' } };
    await writeFile(join(folder, '.frames', 'recovery', 'sessions.json'), JSON.stringify({ version: 1, bindings }));
    const [host] = await claudeRuns(folder, [{ requester: 'host' }]);
    expect(resumed(host!.args)).toBe('new');
  } finally { await cleanup(folder); }
});

const why = 'You have no web search, cannot open web pages, cannot run shell commands and cannot change project files for this request: a guest made it, and the board’s host has not allowed guests’ requests to use the web. If it needs the web, a command, a change to a file, or a file you could only read with a command, say that and why in your reply, and that the host can turn on Web for guests in the agent’s settings. Do not work around it.';
const debate: DebatePayload = { debate: { id: 'ask', turn: 0, of: null, tone: null, asked: null, question: 'Ship on Friday?', asker: 'Ana', agent: 'Claude Code', sides: null, alone: true, posts: [], board: 'Launch' } };

test('a guest request without the web is told it has none and why; the host request is told nothing', async () => {
  const folder = await project('Claude web words ');
  try {
    const [guest, host] = await claudeRuns(folder, [{ requester: 'guest' }, { requester: 'host' }]);
    expect(guest!.prompt).toContain(why);
    expect(host!.prompt).not.toContain('web search');
  } finally { await cleanup(folder); }
});

test('a debate turn without the web is told the same', () => {
  expect(debatePrompt(debate, false)).toContain(why);
  expect(debatePrompt(debate, true)).not.toContain('web search');
});

test('a guest without the web is not told that web search is outside the connector switch', () => {
  const connectors = { requester: 'guest' as const, allowed: [], denied: [] };
  expect(mentionPrompt(payload, [], 'message', connectors, false)).not.toContain('Web search and reading web pages are not connectors.');
  expect(mentionPrompt(payload, [], 'message', connectors, true)).toContain('Web search and reading web pages are not connectors.');
});

type Message = { method: string; params: Record<string, unknown> & { threadId?: string; config?: Record<string, unknown>; sandboxPolicy?: unknown } };

/**
 * A stand-in for the Codex App Server that keeps the requests it is sent. The host's Codex config has two MCP servers of its own,
 * and a thread runs in `sandbox`. `broken` answers config/read with an error.
 */
async function codexRuns(folder: string, requests: { requester: 'host' | 'guest'; web?: boolean; connectors?: ConnectorUse }[], {
  sandbox = { type: 'readOnly' } as object, broken = false, name = 'Codex', text = payload.request.text,
} = {}) {
  const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-requests.jsonl');
  await writeFile(mock, `
    import { appendFileSync } from 'node:fs';
    import { createInterface } from 'node:readline';
    const send = message => console.log(JSON.stringify(message));
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + '\\n');
      if (method === 'initialize') send({ id, result: {} });
      if (method === 'config/read') send(${broken} ? { id, error: { message: 'no' } } : { id, result: { config: { mcp_servers: { node_repl: { command: 'node' }, browser: { url: 'http://localhost/mcp' }, frames: { command: 'other' } } } } });
      if (method === 'thread/start' || method === 'thread/resume') {
        const threadId = method === 'thread/resume' ? params.threadId : 'thread-' + process.pid;
        send({ id, result: { thread: { id: threadId }, sandbox: ${JSON.stringify(sandbox)} } });
      }
      if (method === 'turn/start') {
        send({ id, result: { turn: { id: 'task' } } });
        send({ method: 'item/completed', params: { threadId: params.threadId, turnId: 'task', item: { type: 'agentMessage', text: 'ok' } } });
        send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'task', status: 'completed' } } });
      }
    }
  `);
  const session = await codexAgent(folder, process.execPath, [mock], boardTools).open({ ...binding, name });
  const outcomes = [];
  for (const request of requests) outcomes.push(await session.run({ ...payload, request: { ...payload.request, agent: name, text } }, { requestId: 'save', taskId: 'ask', call: callTool, ...request }));
  const sent = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Message);
  return { outcomes, threads: sent.filter(item => item.method === 'thread/start' || item.method === 'thread/resume'), turns: sent.filter(item => item.method === 'turn/start') };
}
const frames = { command: 'node', args: [...boardTools.args, '--name', 'Codex'], default_tools_approval_mode: 'approve' };

test('a guest can ask renamed Codex to generate an image with the web off', async () => {
  const folder = await project('Renamed Codex guest ');
  try {
    const { outcomes, threads, turns } = await codexRuns(folder, [{ requester: 'guest' }], { name: 'Chatgpt', text: '@Chatgpt, illustrate a lighthouse.' });
    expect(outcomes).toEqual([{ status: 'completed', explanation: 'ok' }]);
    expect(threads[0]!.params.config).toMatchObject({ web_search: 'disabled', features: { image_generation: true } });
    expect(turns[0]!.params['input']).toEqual([expect.objectContaining({
      text: expect.stringContaining('You can generate images; attach them by file path, never as text.'),
    })]);
  } finally { await cleanup(folder); }
});

test('Codex runs a guest request with web search off and without a shell, the host’s MCP servers, plugins or browser', async () => {
  const folder = await project('Codex guest web ');
  try {
    const { threads, turns } = await codexRuns(folder, [{ requester: 'guest' }, { requester: 'host' }]);
    expect(threads[0]!.params.config).toEqual({
      project_doc_max_bytes: 0, web_search: 'disabled',
      features: {
        image_generation: true, shell_tool: false, unified_exec: false, apps: false, plugins: false, browser_use: false,
        browser_use_external: false, browser_use_full_cdp_access: false, computer_use: false, in_app_browser: false, standalone_web_search: false, view_image: false,
      },
      mcp_servers: { frames, node_repl: { enabled: false }, browser: { enabled: false } },
    });
    expect(turns[0]!.params.sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false });
    // The host's request is exactly as before.
    expect(threads[1]!.params.config).toEqual({ project_doc_max_bytes: 0, web_search: 'live', features: { image_generation: true }, mcp_servers: { frames } });
    expect(turns[1]!.params).not.toHaveProperty('sandboxPolicy');
  } finally { await cleanup(folder); }
});

test('Codex keeps the apps of connectors allowed to guests in a guest request without the web', async () => {
  const folder = await project('Codex guest apps ');
  try {
    const docs = { id: 'https://docs.example/mcp', name: 'Google Docs', available: true };
    const { threads } = await codexRuns(folder, [{ requester: 'guest', connectors: { requester: 'guest', allowed: [docs], denied: [] } }]);
    expect(threads[0]!.params.config).toMatchObject({ web_search: 'disabled', features: { apps: true, shell_tool: false, plugins: false } });
  } finally { await cleanup(folder); }
});

test.each(['readOnly', 'workspaceWrite', 'dangerFullAccess', 'externalSandbox'])('Codex runs a guest request without the web read-only and without network, on a %s thread', async type => {
  const folder = await project('Codex sandbox ');
  try {
    const { turns } = await codexRuns(folder, [{ requester: 'guest' }], { sandbox: { type, networkAccess: true } });
    expect(turns[0]!.params.sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false });
  } finally { await cleanup(folder); }
});

test('Codex does not run a guest request when it cannot list what to turn off', async () => {
  const folder = await project('Codex broken config ');
  try {
    const { outcomes, threads } = await codexRuns(folder, [{ requester: 'guest' }], { broken: true });
    expect(outcomes[0]).toMatchObject({ status: 'failed', code: 'runtime_error' });
    expect(threads).toEqual([]);
  } finally { await cleanup(folder); }
});

test('a guest request without the web never resumes the host’s Codex thread, and each keeps its own', async () => {
  const folder = await project('Codex web threads ');
  try {
    const { threads } = await codexRuns(folder, [{ requester: 'host' }, { requester: 'guest' }, { requester: 'host' }, { requester: 'guest' }]);
    expect(threads.map(thread => thread.method)).toEqual(['thread/start', 'thread/start', 'thread/resume', 'thread/resume']);
    expect(threads[3]!.params.threadId).not.toBe(threads[2]!.params.threadId);
  } finally { await cleanup(folder); }
});

test('Codex keeps a guest with the web on a thread apart from the host’s', async () => {
  const folder = await project('Codex guest threads ');
  try {
    const { threads } = await codexRuns(folder, [{ requester: 'host' }, { requester: 'guest', web: true }, { requester: 'host' }]);
    expect(threads.map(thread => thread.method)).toEqual(['thread/start', 'thread/start', 'thread/resume']);
    expect(threads[2]!.params.threadId).not.toBe(threads[1]!.params.threadId);
  } finally { await cleanup(folder); }
});
