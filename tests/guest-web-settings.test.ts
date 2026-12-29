import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AgentSessions } from '../src/server/agent-sessions';
import { openAgentSettings, type AgentCatalog } from '../src/server/agent-settings';
import { claudeCodeAgent } from '../src/server/claude-code';
import { ProjectStore } from '../src/server/store';
import { host } from './board-host';
import { cleanup, object, project } from './helpers';

const claude = { id: 'claude-code', enabled: true, name: 'Claude Code', model: 'default' };
const noCall = () => { throw new Error('No board call.'); };

/** The catalog's one agent keeps the context of every request it is given. */
function recording(received: { web?: boolean }[]): AgentCatalog {
  return { 'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [],
    adapter: () => ({ async open() { return { async run(_payload, context) { received.push(context); return { status: 'completed' as const, explanation: 'ok' }; } }; } }) } };
}

test('guests’ requests get no web until the host allows it, the host’s own always do, and the choice survives a restart', async () => {
  const folder = await project('Guest web switch ');
  try {
    const received: { web?: boolean }[] = [];
    const adapter = await openAgentSettings(folder, recording(received));
    await adapter.settings.update({ agents: [claude] });
    expect(await adapter.settings.read()).toMatchObject({ agents: [{ guestWeb: false }] });
    const session = await adapter.open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' });
    const ask = async (requester?: 'host' | 'guest') => {
      await session.run({}, { requestId: 'save', taskId: 'ask', call: noCall, ...(requester ? { requester } : {}) });
      return received.at(-1)!.web;
    };
    expect([await ask('guest'), await ask('host'), await ask()]).toEqual([false, true, false]);

    // Switching it on reaches the next request of an open session.
    expect(await adapter.settings.update({ agents: [{ ...claude, guestWeb: true }] })).toMatchObject({ agents: [{ guestWeb: true }] });
    expect([await ask('guest'), await ask('host')]).toEqual([true, true]);

    // A save that leaves it out keeps it.
    await adapter.settings.update({ agents: [claude] });
    expect(JSON.parse(await readFile(join(folder, '.frames', 'agents.json'), 'utf8')).agents['claude-code']).toMatchObject({ guestWeb: true });
    expect(await (await openAgentSettings(folder, recording([]))).settings.read()).toMatchObject({ agents: [{ guestWeb: true }] });
  } finally { await cleanup(folder); }
});

test('only true turns web for guests on: a saved word does not, and a submitted one is refused', async () => {
  const folder = await project('Guest web words ');
  try {
    const first = await openAgentSettings(folder, recording([]));
    await first.settings.update({ agents: [claude] });
    for (const bad of ['yes', 1, null]) expect(await first.settings.update({ agents: [{ ...claude, guestWeb: bad }] })).toEqual({ problem: 'Turn web for guests on or off.' });
    const file = join(folder, '.frames', 'agents.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    saved.agents['claude-code'].guestWeb = 'true';
    await writeFile(file, JSON.stringify(saved));
    expect(await (await openAgentSettings(folder, recording([]))).settings.read()).toMatchObject({ agents: [{ guestWeb: false }] });
  } finally { await cleanup(folder); }
});

test('a Share-link guest cannot turn web for guests on, whatever headers they send', async () => {
  const folder = await project('Guest web route ');
  const running = await host(folder);
  try {
    const guest = await running.join();
    const response = await guest.post('/api/agent-settings', { agents: [{ ...claude, guestWeb: true }] });
    expect(response.status).toBe(403);
    const put = await fetch(running.local + '/api/agent-settings', { method: 'PUT',
      headers: { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7', Cookie: guest.cookie, Origin: 'https://board.example.ts.net', 'X-Frames-Board': running.store.boardId, 'Content-Type': 'application/json' },
      body: JSON.stringify({ agents: [{ ...claude, guestWeb: true }] }) });
    expect([put.status, await put.json()]).toEqual([403, { error: 'Only the host can manage agents.' }]);
  } finally { await running.stop(); await running.store.idle(); await cleanup(folder); }
});

test('a guest’s saved mention reaches Claude Code without the web, and the host’s with it', async () => {
  const folder = await project('Guest web mention ');
  try {
    const mock = join(folder, 'claude.mjs'), log = join(folder, 'runs.jsonl');
    await writeFile(mock, `
      import { appendFileSync } from 'node:fs';
      for await (const chunk of process.stdin) void chunk;
      const args = process.argv.slice(2);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
      const session = args[Math.max(args.indexOf('--session-id'), args.indexOf('--resume')) + 1];
      console.log(JSON.stringify({ type: 'result', session_id: session, is_error: false, result: 'ok', permission_denials: [] }));
    `);
    const store = await ProjectStore.open(folder);
    const adapter = await openAgentSettings(folder, { 'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [],
      adapter: settings => claudeCodeAgent(folder, process.execPath, [mock], { command: 'node', args: ['frames.mjs', 'mcp'] }, settings) } });
    await adapter.settings.update({ agents: [claude] });
    const sessions = new AgentSessions(store, adapter);
    await sessions.connect();
    await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('origin') } }] });
    await store.change({ id: 'join', commands: [{ type: 'rename', participantId: 'browser-guest', name: 'Ana' }] }, 'browser-guest');
    const agent = Object.values(store.read().participants).find(actor => actor.kind === 'agent')!;
    for (const [id, by] of [['from-guest', 'browser-guest'], ['from-host', store.ownerId]] as const) {
      const saved = await store.change({ id: `save-${id}`, commands: [{ type: 'discuss', discussion: { id: `thread-${id}`, objectId: null, message: { id, text: '@Claude Code help', mentions: [agent.id] } } }] }, by);
      await sessions.dispatchMentions(saved.createdMessages);
      await sessions.idle();
    }
    await store.idle();
    const runs = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    expect(runs.map(args => args[args.indexOf('--allowedTools') + 1])).toEqual(['mcp__frames', 'mcp__frames,WebSearch,WebFetch']);
  } finally { await cleanup(folder); }
});
