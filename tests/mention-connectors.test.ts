import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { Connector, ConnectorUse } from '../src/domain/connectors';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { cleanup, project } from './helpers';
import { mentionPrompt } from '../src/server/mention-prompt';
import type { MentionPayload } from '../src/server/mention-context';

const payload = {
  request: { id: 'ask', taskId: 'ask', discussionId: 'thread', text: '@Claude Code tighten the intro of this doc', from: 'Host', agent: 'Claude Code' },
  origin: null, selection: { items: [], omitted: [], truncated: false }, priorObjects: { items: [], omitted: [], truncated: false },
  attachments: { items: [], omitted: [], truncated: false }, board: { title: 'Plans', revision: 3, hint: '' },
} as MentionPayload;
const docs: Connector = { id: 'https://docs.example/mcp', name: 'Google Docs', available: true };
const drive: Connector = { id: 'https://drive.example/mcp', name: 'Google Drive', available: true };

const connectorLines = (prompt: string) => prompt.split('\n').filter(line => /onnector|outside/.test(line));

test.each(['message', 'system'] as const)('a mention with connectors off is exactly the prompt of a board without connectors (%s)', rules => {
  expect(mentionPrompt(payload, [], rules, undefined)).toBe(mentionPrompt(payload, [], rules));
  expect(connectorLines(mentionPrompt(payload, [], rules))).toEqual([]);
});

test.each(['message', 'system'] as const)('a request allowed connectors names them and asks for a link to every outside change (%s)', rules => {
  expect(connectorLines(mentionPrompt(payload, [], rules, { requester: 'host', allowed: [docs, drive], denied: [] }))).toEqual([
    'Only use these connectors for outside services: Google Docs, Google Drive. If one is missing, name it and say the host can enable it in agent settings. Never bypass restrictions. Web search and reading web pages are not connectors.',
    'Make outside changes without asking. Name and link each outside change in your reply, e.g. Edited [Plan](https://example.org/plan). For each item created outside the board, add a link card near the request (add_objects, type link, url, text). Omit outside changes if none.',
  ]);
});

test('a request with no connector allowed says what is missing and who can enable it, and offers no outside change', () => {
  expect(connectorLines(mentionPrompt(payload, [], 'message', { requester: 'guest', allowed: [], denied: [docs] }))).toEqual([
    'No connector may be used for this request. If it needs an outside service such as Google Docs, say what is missing and that the host can enable it in the agent’s settings; do not work around it. Web search and reading web pages are not connectors.',
  ]);
});

// How the adapters launch the agent for those requests.
const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };
const claudeBinding = { boardId: 'board', agentId: 'agent', name: 'Claude Code' };
const callTool = () => { throw new Error('Unexpected board tool call.'); };
const unusable: Connector = { id: 'https://monid.example/mcp', name: 'Monid MCP', available: false };

/** A stand-in for Claude Code that writes the arguments and prompt of each run to a file, one JSON line per run. */
async function claudeRuns(folder: string, requests: { requester: 'host' | 'guest'; web?: boolean; connectors?: ConnectorUse; settings?: { fast?: boolean } }[], denyPowerShell?: boolean) {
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
  let fast = false;
  const session = await claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => fast ? { fast: true } : {}, undefined, undefined, undefined, denyPowerShell).open(claudeBinding);
  for (const { settings, ...request } of requests) {
    fast = settings?.fast ?? false;
    await session.run(payload, { requestId: 'save', taskId: 'ask', call: callTool, ...request });
  }
  return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { args: string[]; prompt: string });
}
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test('Claude Code with connectors off starts with the board tools and web search approved, strict MCP loading and no connector words', async () => {
  const folder = await project('Claude lean ');
  try {
    const [run] = await claudeRuns(folder, [{ requester: 'host' }]);
    const { args } = run!;
    const id = after(args, '--session-id')!;
    expect(args).toEqual([
      '--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', '--session-id', id,
      '--strict-mcp-config', '--setting-sources', 'project,local',
      '--mcp-config', JSON.stringify({ mcpServers: { frames: { command: 'node', args: [...boardTools.args, '--name', 'Claude Code'], alwaysLoad: true } } }),
      '--allowedTools', 'mcp__frames,WebSearch,WebFetch',
      '--disallowedTools', 'Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage',
      '--settings', JSON.stringify({ disableBundledSkills: true }),
    ]);
    expect(connectorLines(run!.prompt)).toEqual([]);
  } finally { await cleanup(folder); }
});

test('Claude Code keeps PowerShell unless the host has Git Bash for Claude Code to use instead', async () => {
  const folder = await project('Claude shells ');
  try {
    const [without] = await claudeRuns(folder, [{ requester: 'host' }]);
    expect(after(without!.args, '--disallowedTools')).toBe('Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage');
    const [withBash] = (await claudeRuns(folder, [{ requester: 'host' }], true)).slice(-1);
    expect(after(withBash!.args, '--disallowedTools')).toBe('Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage,PowerShell');
  } finally { await cleanup(folder); }
});

test('Claude Code with a connector allowed loads only that one and approves only its tools', async () => {
  const folder = await project('Claude docs ');
  try {
    const [run] = await claudeRuns(folder, [{ requester: 'host', connectors: { requester: 'host', allowed: [docs], denied: [drive, unusable] }, settings: { fast: true } }]);
    const { args, prompt } = run!;
    expect(args).not.toContain('--strict-mcp-config');
    expect(after(args, '--setting-sources')).toBe('project,local');
    expect(args.filter(arg => arg === '--settings')).toHaveLength(1);
    expect(JSON.parse(after(args, '--settings')!)).toEqual({
      fastMode: true,
      disableBundledSkills: true,
      allowedMcpServers: [{ serverName: 'frames' }, { serverUrl: docs.id }],
      deniedMcpServers: [{ serverUrl: drive.id }, { serverUrl: unusable.id }],
    });
    expect(after(args, '--allowedTools')).toBe('mcp__frames,WebSearch,WebFetch,mcp__claude_ai_Google_Docs');
    expect(after(args, '--disallowedTools')).toBe('mcp__claude_ai_Google_Drive,mcp__claude_ai_Monid_MCP,Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage');
    expect(prompt).toContain('Only use these connectors for outside services: Google Docs.');
  } finally { await cleanup(folder); }
});

test('Claude Code names a connector\u2019s tools however its name is punctuated, and denies both spellings it might use', async () => {
  const folder = await project('Claude names ');
  try {
    const odd: Connector = { id: 'https://odd.example/mcp', name: 'Foo (beta)', available: true };
    const [run] = await claudeRuns(folder, [{ requester: 'host', connectors: { requester: 'host', allowed: [odd], denied: [{ ...drive, name: 'Sheets & Slides' }] } }]);
    expect(after(run!.args, '--allowedTools')).toBe('mcp__frames,WebSearch,WebFetch,mcp__claude_ai_Foo_beta');
    expect(after(run!.args, '--disallowedTools')).toBe('mcp__claude_ai_Sheets___Slides,mcp__claude_ai_Sheets_Slides,Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage');
  } finally { await cleanup(folder); }
});

test('Claude Code for a request with no connector allowed starts as lean as with connectors off, and tells the agent what is missing', async () => {
  const folder = await project('Claude guest ');
  try {
    // A guest the host allows the web, so that the connectors are the only difference.
    const [lean, guest] = await claudeRuns(folder, [{ requester: 'host' }, { requester: 'guest', web: true, connectors: { requester: 'guest', allowed: [], denied: [] } }]);
    const strip = (args: string[]) => args.map(arg => arg === args[Math.max(args.indexOf('--session-id'), args.indexOf('--resume')) + 1] ? 'ID' : arg).map(arg => arg === '--resume' ? '--session-id' : arg);
    expect(strip(guest!.args)).toEqual(strip(lean!.args));
    expect(connectorLines(guest!.prompt)).toEqual([
      'No connector may be used for this request. If it needs an outside service such as Google Docs, say what is missing and that the host can enable it in the agent’s settings; do not work around it. Web search and reading web pages are not connectors.',
    ]);
  } finally { await cleanup(folder); }
});

test('Claude Code starts a new session when the connectors a request may use change, and resumes it when they do not', async () => {
  const folder = await project('Claude policy ');
  try {
    const allowed = (...list: Connector[]): ConnectorUse => ({ requester: 'host', allowed: list, denied: [] });
    const runs = await claudeRuns(folder, [
      { requester: 'host' }, { requester: 'host' },
      { requester: 'host', connectors: allowed(docs) }, { requester: 'host', connectors: allowed(docs) },
      { requester: 'guest', connectors: { requester: 'guest', allowed: [], denied: [] } },
    ]);
    expect(runs.map(({ args }) => args.includes('--resume') ? 'resume' : 'new')).toEqual(['new', 'resume', 'new', 'resume', 'new']);
  } finally { await cleanup(folder); }
});

const codexBinding = { boardId: 'board', agentId: 'agent', name: 'Codex' };

/** A stand-in for the Codex App Server that writes the parameters of each thread it starts or resumes, one JSON line each. */
async function codexThreads(folder: string, requests: { requester: 'host' | 'guest'; web?: boolean; connectors?: ConnectorUse }[]) {
  const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-threads.jsonl');
  await writeFile(mock, `
    import { appendFileSync } from 'node:fs';
    import { createInterface } from 'node:readline';
    const send = message => console.log(JSON.stringify(message));
    let count = 0;
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (method === 'initialize') send({ id, result: {} });
      if (method === 'thread/start' || method === 'thread/resume') {
        appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + '\\n');
        send({ id, result: { thread: { id: 'thread-' + (method === 'thread/start' ? ++count : params.threadId.split('-')[1]) } } });
      }
      if (method === 'turn/start') {
        send({ id, result: { turn: { id: 'task' } } });
        send({ method: 'item/completed', params: { threadId: params.threadId, turnId: 'task', item: { type: 'agentMessage', text: 'ok' } } });
        send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'task', status: 'completed' } } });
      }
    }
  `);
  const session = await codexAgent(folder, process.execPath, [mock], boardTools).open(codexBinding);
  for (const request of requests) await session.run(payload, { requestId: 'save', taskId: 'ask', call: callTool, ...request });
  return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { method: string; params: { config: Record<string, unknown> } });
}
const frames = { command: 'node', args: [...boardTools.args, '--name', 'Codex'], default_tools_approval_mode: 'approve' };

test('Codex with connectors off starts with exactly the board tools and no apps', async () => {
  const folder = await project('Codex lean ');
  try {
    const [thread] = await codexThreads(folder, [{ requester: 'host' }]);
    expect(thread!.params.config).toEqual({ project_doc_max_bytes: 0, web_search: 'live', features: { image_generation: true }, mcp_servers: { frames } });
  } finally { await cleanup(folder); }
});

test('Codex with a connector allowed turns on only that app and switches every other app the agent has off', async () => {
  const folder = await project('Codex docs ');
  try {
    const [thread] = await codexThreads(folder, [{ requester: 'host', connectors: { requester: 'host', allowed: [docs], denied: [drive, unusable] } }]);
    expect(thread!.params.config).toEqual({
      project_doc_max_bytes: 0, web_search: 'live', features: { image_generation: true, apps: true }, mcp_servers: { frames },
      apps: { _default: { enabled: false }, [docs.id]: { enabled: true, default_tools_approval_mode: 'approve' }, [drive.id]: { enabled: false }, [unusable.id]: { enabled: false } },
    });
  } finally { await cleanup(folder); }
});

test('Codex for a request with no connector allowed starts as lean as with connectors off, and tells the agent what is missing', async () => {
  const folder = await project('Codex guest ');
  try {
    const [thread] = await codexThreads(folder, [{ requester: 'guest', web: true, connectors: { requester: 'guest', allowed: [], denied: [docs] } }]);
    expect(thread!.params.config).toEqual({ project_doc_max_bytes: 0, web_search: 'live', features: { image_generation: true }, mcp_servers: { frames } });
  } finally { await cleanup(folder); }
});

test('Codex starts a new thread when the connectors a request may use change, and resumes it when they do not', async () => {
  const folder = await project('Codex policy ');
  try {
    const allowed: ConnectorUse = { requester: 'host', allowed: [docs], denied: [] };
    const threads = await codexThreads(folder, [{ requester: 'host' }, { requester: 'host' }, { requester: 'host', connectors: allowed }, { requester: 'host', connectors: allowed }, { requester: 'host' }]);
    expect(threads.map(({ method }) => method)).toEqual(['thread/start', 'thread/resume', 'thread/start', 'thread/resume', 'thread/start']);
  } finally { await cleanup(folder); }
});
