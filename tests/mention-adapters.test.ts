import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { claudeCodeAgent } from '../src/server/claude-code';
import { codexAgent } from '../src/server/codex';
import { mentionPayload } from '../src/server/mention-context';
import { ProjectStore } from '../src/server/store';
import { must, cleanup, object, project  } from './helpers';
import { noRun } from '../src/server/run-records';

const boardTools = { command: 'node', args: ['frames.mjs', 'mcp', '--project', 'C:/project'] };
const binding = { boardId: 'board', agentId: 'agent', name: 'Codex' };
const context = { requestId: 'save', taskId: 'ask', call: () => { throw new Error('Unexpected board tool call.'); } };

test('Claude Code reports its own tools as project work but leaves board-tool progress to FRAMES', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'activity.mjs');
    await writeFile(mock, `
      for await (const chunk of process.stdin) void chunk;
      console.log(JSON.stringify({ type: 'assistant', message: { content: [
        { type: 'tool_use', name: 'Bash', input: { command: 'private command' } },
        { type: 'tool_use', name: 'mcp__frames__read_objects', input: { ids: ['pricing'] } },
        { type: 'tool_use', name: 'ToolSearch', input: { query: 'private query' } },
      ] } }));
      console.log(JSON.stringify({ type: 'result', is_error: false, result: 'FRAME-abcd1234', permission_denials: [] }));
    `);
    const observed: string[] = [];
    const session = await claudeCodeAgent(folder, process.execPath, [mock]).open({ ...binding, name: 'Claude Code' });
    await session.run({ scenario: 'discussion' }, { ...context, run: { ...noRun,
      activity: kind => { observed.push(kind); },
    } });
    expect(observed).toEqual(['project', 'project']);
  } finally { await cleanup(folder); }
});

test('Codex reports native activity at tool start through the session, without duplicating completed steps', async () => {
  const folder = await project();
  try {
    const mock = join(folder, 'activity.mjs');
    await writeFile(mock, `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start') send({ id, result: { thread: { id: 'dedicated' } } });
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          const item = (method, item) => send({ method, params: { threadId: 'dedicated', turnId: 'task', item } });
          item('item/started', { type: 'reasoning' });
          item('item/started', { type: 'commandExecution', command: 'private command' });
          item('item/completed', { type: 'commandExecution', command: 'private command' });
          item('item/started', { type: 'mcpToolCall', server: 'frames', tool: 'read_objects' });
          item('item/started', { type: 'imageGeneration' });
          item('item/completed', { type: 'imageGeneration' });
          item('item/completed', { type: 'agentMessage', text: 'FRAME-abcd1234' });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const observed: string[] = [];
    const session = await codexAgent(folder, process.execPath, [mock]).open(binding);
    await session.run({ scenario: 'discussion' }, { ...context, run: { ...noRun,
      activity: kind => { observed.push(kind); }, step: (kind, name) => { observed.push(`${kind}:${name}`); },
    } });
    expect(observed).toEqual(['project', 'native:shell', 'image', 'native:imageGeneration']);
  } finally { await cleanup(folder); }
});

/** Saves a guest's `@Name` message on the origin and waits for the agent's result. */
async function mention(folder: string, name: string, adapter: AgentAdapter, text = 'what is missing?') {
  const store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('origin'), content: { text: 'Launch checklist' } } }] });
  const sessions = new AgentSessions(store, connectAgents({ [name]: adapter }));
  await sessions.connect();
  const agent = Object.values(store.read().participants).find(actor => actor.kind === 'agent')!;
  const request = { id: 'save', commands: [{ type: 'discuss' as const, discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: `@${name} ${text}`, mentions: [agent.id] } } }] };
  const saved = await store.change(request, 'browser-guest');
  await sessions.dispatchMentions(saved.createdMessages);
  await sessions.idle();
  await store.idle();
  return { progress: sessions.progress('origin')[0], reply: must(store.read().discussions[0], 'store.read().discussions[0]').messages.at(-1)! };
}

test.each([undefined, 'message', 'system'] as const)('Claude Code receives mention rules in %s mode', async rules => {
  const folder = await project('Claude mention ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-call.json');
    await writeFile(mock, `
      import { writeFileSync } from 'node:fs';
      let prompt = '';
      for await (const chunk of process.stdin) prompt += chunk;
      const args = process.argv.slice(2);
      writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt }));
      const session = args[args.indexOf('--session-id') + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'The rollback plan is missing.', permission_denials: [] }));
    `);
    const { progress, reply } = await mention(folder, 'Claude Code', claudeCodeAgent(folder, process.execPath, [mock], boardTools, undefined, undefined, undefined, rules));
    expect(progress).toMatchObject({ status: 'completed', agentName: 'Claude Code' });
    expect(reply.text).toBe('The rollback plan is missing.');
    const { args, prompt } = JSON.parse(await readFile(log, 'utf8')) as { args: string[]; prompt: string };
    const config = JSON.parse(must(args[args.indexOf('--mcp-config') + 1], 'args[args.indexOf(\'--mcp-config\') + 1]'));
    expect(config).toEqual({ mcpServers: { frames: { command: 'node', args: [...boardTools.args, '--name', 'Claude Code'], alwaysLoad: true } } });
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__frames,WebSearch,WebFetch');
    expect(prompt).toContain('@Claude Code what is missing?');
    expect(args.includes('--append-system-prompt')).toBe(rules === 'system');
    const instructions = rules === 'system' ? args[args.indexOf('--append-system-prompt') + 1]! : prompt;
    expect(instructions).toContain('Respect tool denials and do not work around them.');
    if (rules === 'system') {
      expect(instructions).not.toContain('Launch checklist');
      expect(instructions).not.toContain('Claude Code');
      expect(instructions).not.toContain('taskId "ask"');
      expect(prompt).not.toContain('Respect tool denials');
      expect(prompt).toContain('"taskId":"ask"');
    }

  } finally { await cleanup(folder); }
});

test('Claude Code mentions run with only FRAMES\'s own setup, next to the board tools, the guides and Fast mode', async () => {
  const folder = await project('Claude lean ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + String.fromCharCode(10));
      console.log(JSON.stringify({ type: 'result', session_id: args[args.indexOf('--session-id') + 1], is_error: false, result: 'Done.', permission_denials: [] }));
    `);
    await mention(folder, 'Claude Code', claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => ({ model: 'sonnet', effort: 'low', fast: true }), guideFolders));
    const args = JSON.parse(must((await readFile(log, 'utf8')).trim().split('\n')[0], '(await readFile(log, \'utf8\')).trim().split(\'\\n\')[0]')) as string[];
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('project,local');
    expect(args.filter(arg => arg === '--setting-sources')).toHaveLength(1);
    expect(args[args.indexOf('--plugin-dir') + 1]).toBe(guideFolders.plugin);
    expect(JSON.parse(must(args[args.indexOf('--mcp-config') + 1], 'args[args.indexOf(\'--mcp-config\') + 1]')).mcpServers).toHaveProperty('frames');
    expect(args[args.indexOf('--settings') + 1]).toBe('{"fastMode":true,"disableBundledSkills":true}');
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__frames,WebSearch,WebFetch');
    expect(args[args.indexOf('--disallowedTools') + 1]).toBe('Artifact,ArtifactComments,ArtifactData,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,DesignSync,ReportFindings,Task,ListAgents,SendMessage');
  } finally { await cleanup(folder); }
});

test('Claude Code turns without board tools get neither lean flag', async () => {
  const folder = await project('Claude no board tools ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-call.json');
    await writeFile(mock, `
      import { writeFileSync } from 'node:fs';
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      writeFileSync(${JSON.stringify(log)}, JSON.stringify(args));
      console.log(JSON.stringify({ type: 'result', session_id: args[args.indexOf('--session-id') + 1], is_error: false, result: 'Done.', permission_denials: [] }));
    `);
    const session = await claudeCodeAgent(folder, process.execPath, [mock]).open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' });
    await session.run({ scenario: 'discussion' }, { requestId: 'save', taskId: 'ask', call: () => { throw new Error('Unexpected board tool call.'); } });
    const args = JSON.parse(await readFile(log, 'utf8')) as string[];
    expect(args).not.toContain('--strict-mcp-config');
    expect(args).not.toContain('--setting-sources');
    expect(args).not.toContain('--disallowedTools');
    expect(args).not.toContain('--settings');
  } finally { await cleanup(folder); }
});

test('Claude Code reports its permission denials as a refused tool request', async () => {
  const folder = await project('Claude denied ');
  try {
    const mock = join(folder, 'claude.mjs');
    await writeFile(mock, `
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2), session = args[args.indexOf('--session-id') + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'I could not edit the file.', permission_denials: [{ tool_name: 'Write' }] }));
    `);
    const { progress, reply } = await mention(folder, 'Claude Code', claudeCodeAgent(folder, process.execPath, [mock], boardTools));
    expect(progress).toMatchObject({ status: 'failed', error: { code: 'permission_denied' } });
    expect(reply.text).toBe('I could not edit the file.\n\nClaude Code denied a tool request.');
  } finally { await cleanup(folder); }
});

test('Codex receives board tools and loads repository guidance on demand for mentions', async () => {
  const folder = await project('Codex mention ');
  try {
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-call.json');
    await writeFile(mock, `
      import { writeFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      const seen = {};
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start') { seen.thread = params; send({ id, result: { thread: { id: 'dedicated' } } }); }
        if (method === 'turn/start') {
          seen.turn = params;
          writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen));
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'Add a rollback plan.' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const { progress, reply } = await mention(folder, 'Codex', codexAgent(folder, process.execPath, [mock], boardTools));
    expect(progress).toMatchObject({ status: 'completed', agentName: 'Codex' });
    expect(reply.text).toBe('Add a rollback plan.');
    const seen = JSON.parse(await readFile(log, 'utf8'));
    // The FRAMES board tools run without a prompt; Codex keeps its own approvals for everything else.
    expect(seen.thread.config).toEqual({
      project_doc_max_bytes: 0,
      web_search: 'live',
      features: { image_generation: true },
      mcp_servers: { frames: { command: 'node', args: [...boardTools.args, '--name', 'Codex'], default_tools_approval_mode: 'approve' } },
    });
    expect(seen.turn.input[0].text).toContain('@Codex what is missing?');
  } finally { await cleanup(folder); }
});

test.each(['Claude Code', 'Codex'])('%s reports a session it cannot resume and starts a new one on the next mention', async name => {
  const folder = await project(name + ' resume ');
  try {
    const mock = join(folder, 'agent.mjs');
    await writeFile(mock, name === 'Claude Code' ? `
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      if (args.includes('--resume')) {
        console.error('No conversation found with session ID: ' + args[args.indexOf('--resume') + 1]);
        process.exit(1);
      }
      const session = args[args.indexOf('--session-id') + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'Answered.', permission_denials: [] }));
    ` : `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start') send({ id, result: { thread: { id: 'dedicated' } } });
        if (method === 'thread/resume') send({ id, error: { message: 'Session not found' } });
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'Answered.' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [{ type: 'create', object: object('origin') }] });
    const adapter = name === 'Claude Code' ? claudeCodeAgent : codexAgent;
    const sessions = new AgentSessions(store, connectAgents({ [name]: adapter(folder, process.execPath, [mock], boardTools) }));
    await sessions.connect();
    const agent = Object.values(store.read().participants).find(actor => actor.kind === 'agent')!;
    for (const [i, id] of ['first', 'second', 'third'].entries()) {
      const message = { id, text: `@${name} go on`, mentions: [agent.id] };
      const request = { id: `save-${id}`, commands: [i === 0
        ? { type: 'discuss' as const, discussion: { id: 'thread', objectId: 'origin', message } }
        : { type: 'reply' as const, discussionId: 'thread', message }] };
      const saved = await store.change(request, 'browser-guest');
      await sessions.dispatchMentions(saved.createdMessages);
      await sessions.idle();
    }
    await store.idle();
    expect(sessions.progress('origin').map(task => task.error?.code ?? task.status)).toEqual(['completed', 'session_unavailable', 'completed']);
  } finally { await cleanup(folder); }
});

test('Claude Code runs each mention with the model the host chose at that moment, and none for the default', async () => {
  const folder = await project('Claude model ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + String.fromCharCode(10));
      const session = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id') + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'Done.', permission_denials: [] }));
    `);
    let model: string | undefined = 'sonnet';
    const adapter = claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => ({ model }));
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [{ type: 'create', object: object('origin') }] });
    const sessions = new AgentSessions(store, connectAgents({ 'Claude Code': adapter }));
    await sessions.connect();
    const agent = Object.values(store.read().participants).find(actor => actor.kind === 'agent')!;
    for (const [i, id] of ['first', 'second'].entries()) {
      const message = { id, text: '@Claude Code go on', mentions: [agent.id] };
      const saved = await store.change({ id: `save-${id}`, commands: [i === 0
        ? { type: 'discuss' as const, discussion: { id: 'thread', objectId: 'origin', message } }
        : { type: 'reply' as const, discussionId: 'thread', message }] }, 'browser-guest');
      await sessions.dispatchMentions(saved.createdMessages);
      await sessions.idle();
      model = undefined;
    }
    await store.idle();
    const [first, second] = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    expect(must(must(first, 'first')[must(first, 'first').indexOf('--model') + 1], 'command-line argument')).toBe('sonnet');
    expect(second).not.toContain('--model');
  } finally { await cleanup(folder); }
});

test('Codex starts and resumes its thread with the model the host chose at that moment, and none for the default', async () => {
  const folder = await project('Codex model ');
  try {
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-threads.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' || method === 'thread/resume') {
          appendFileSync(${JSON.stringify(log)}, JSON.stringify(params.config ?? {}) + String.fromCharCode(10));
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'Done.' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    let model: string | undefined = 'gpt-6.2-astra';
    const adapter = codexAgent(folder, process.execPath, [mock], boardTools, () => ({ model }));
    const session = await adapter.open(binding);
    expect(await session.run({ scenario: 'discussion' }, context)).toMatchObject({ status: 'failed', code: 'unexpected_reply' });
    model = undefined;
    await session.run({ scenario: 'discussion' }, context);
    const [first, second] = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
    expect(must(first, 'first')['model']).toBe('gpt-6.2-astra');
    expect(second).not.toHaveProperty('model');
  } finally { await cleanup(folder); }
});

test('Claude Code runs with the reasoning level and fast speed the host chose', async () => {
  const folder = await project('Claude effort ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + String.fromCharCode(10));
      const session = args[args.indexOf('--session-id') + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'Done.', permission_denials: [] }));
    `);
    let settings: { effort?: string; fast?: boolean } = { effort: 'high', fast: true };
    const session = await claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => settings).open({ ...binding, name: 'Claude Code' });
    await session.run({ scenario: 'discussion' }, context);
    const [call] = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    expect(must(must(call, 'call')[must(call, 'call').indexOf('--effort') + 1], 'command-line argument')).toBe('high');
    expect(JSON.parse(must(must(call, 'call')[must(call, 'call').indexOf('--settings') + 1], 'command-line argument'))).toEqual({ fastMode: true });
    settings = {};
  } finally { await cleanup(folder); }
});

test('Codex runs its thread with the reasoning level and fast speed the host chose', async () => {
  const folder = await project('Codex effort ');
  try {
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-threads.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start') { appendFileSync(${JSON.stringify(log)}, JSON.stringify(params.config ?? {}) + String.fromCharCode(10)); send({ id, result: { thread: { id: 'dedicated' } } }); }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const session = await codexAgent(folder, process.execPath, [mock], boardTools, () => ({ effort: 'xhigh', fast: true })).open(binding);
    await session.run({ scenario: 'discussion' }, context);
    const [config] = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
    expect(config).toMatchObject({ model_reasoning_effort: 'xhigh', service_tier: 'priority' });
  } finally { await cleanup(folder); }
});

const guideFolders = { plugin: 'C:/project/.frames/guides', skills: 'C:/project/.frames/guides/skills' };

test('Claude Code loads the installed guides as a plugin for a mention, lists them in the prompt, and adds nothing without them', async () => {
  const folder = await project('Claude guides ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'claude-calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      let prompt = '';
      for await (const chunk of process.stdin) prompt += chunk;
      const args = process.argv.slice(2);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt }) + String.fromCharCode(10));
      console.log(JSON.stringify({ type: 'result', session_id: args[args.indexOf('--session-id') + 1], is_error: false, result: 'Done.', permission_denials: [] }));
    `);
    await mention(folder, 'Claude Code', claudeCodeAgent(folder, process.execPath, [mock], boardTools, () => ({}), guideFolders));
    const other = await project('Claude no guides ');
    try { await mention(other, 'Claude Code', claudeCodeAgent(other, process.execPath, [mock], boardTools)); } finally { await cleanup(other); }
    const [withGuides, without] = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { args: string[]; prompt: string });
    expect(must(must(withGuides, 'guide invocation').args[must(withGuides, 'guide invocation').args.indexOf('--plugin-dir') + 1], 'withGuides.args[withGuides.args.indexOf(\'--plugin-dir\') + 1]')).toBe(guideFolders.plugin);
    expect(must(withGuides, 'withGuides').prompt).toContain('- large-documents: ');
    expect(must(without, 'without').args).not.toContain('--plugin-dir');
  } finally { await cleanup(folder); }
});

test('Codex is pointed at the installed guides before its thread starts, and lists them in the prompt', async () => {
  const folder = await project('Codex guides ');
  try {
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'codex-calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + String.fromCharCode(10));
        if (method === 'initialize' || method === 'skills/extraRoots/set') send({ id, result: {} });
        if (method === 'thread/start') send({ id, result: { thread: { id: 'dedicated' } } });
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'Done.' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const { progress } = await mention(folder, 'Codex', codexAgent(folder, process.execPath, [mock], boardTools, () => ({}), guideFolders));
    expect(progress).toMatchObject({ status: 'completed' });
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { method: string; params: any });
    expect(calls.map(call => call.method)).toEqual(['initialize', 'initialized', 'skills/extraRoots/set', 'thread/start', 'turn/start']);
    expect(must(calls[2], 'calls[2]').params).toEqual({ extraRoots: [guideFolders.skills] });
    expect(must(calls[4], 'calls[4]').params.input[0].text).toContain('- large-documents: ');
  } finally { await cleanup(folder); }
});


test.each([undefined, 'message', 'system'] as const)('Codex starts and resumes with mention rules in %s mode', async rules => {
  const folder = await project('Codex standing rules ');
  const store = await ProjectStore.open(folder);
  try {
    await store.change({ id: 'seed', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'distinct-task', text: 'Distinct request body', mentions: [] } } }] });
    const mock = join(folder, 'app-server.mjs'), log = join(folder, 'calls.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' || method === 'thread/resume') {
          appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + String.fromCharCode(10));
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start') {
          appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + String.fromCharCode(10));
          send({ id, result: { turn: { id: 'task' } } });
          send({ method: 'item/completed', params: { threadId: 'dedicated', turnId: 'task', item: { type: 'agentMessage', text: 'FRAME-abcd1234' } } });
          send({ method: 'turn/completed', params: { threadId: 'dedicated', turn: { id: 'task', status: 'completed' } } });
        }
      }
    `);
    const session = await codexAgent(folder, process.execPath, [mock], boardTools, undefined, undefined, rules).open(binding);
    const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'distinct-task', agentName: 'Codex' });
    await session.run(payload, context);
    await session.run({ ...payload, request: { ...payload.request, taskId: 'next-task', text: 'Next request body' }, board: { ...payload.board, revision: 987 } }, context);
    await session.run({ scenario: 'discussion' }, context);
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(calls.map(call => call.method)).toEqual(['thread/start', 'turn/start', 'thread/resume', 'turn/start', 'thread/resume', 'turn/start']);
    for (const index of [0, 2]) {
      const thread = calls[index].params, prompt = calls[index + 1].params.input[0].text;
      expect('developerInstructions' in thread).toBe(rules === 'system');
      const instructions = rules === 'system' ? thread.developerInstructions : prompt;
      expect(instructions).toContain('Respect tool denials and do not work around them.');
      if (rules === 'system') {
        for (const value of ['distinct-task', 'next-task', 'Distinct request body', 'Next request body', '987', 'Codex', payload.board.title]) expect(instructions).not.toContain(value);
        expect(prompt).not.toContain('Respect tool denials');
      }
    }
    expect(calls[0].params.developerInstructions).toBe(calls[2].params.developerInstructions);
    expect(calls[3].params.input[0].text).toContain('"revision":987');
    expect(calls[3].params.input[0].text).toContain('next-task');
    expect(calls[4].params).not.toHaveProperty('developerInstructions');
  } finally { await store.idle(); await cleanup(folder); }
});
