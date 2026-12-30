import { expect, test } from 'vitest';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Connector } from '../src/domain/connectors';
import { openAgentSettings, type AgentCatalog } from '../src/server/agent-settings';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, cleanup, project } from './helpers';

const docs: Connector = { id: 'https://docs.example/mcp', name: 'Google Docs', available: true };
const drive: Connector = { id: 'https://drive.example/mcp', name: 'Google Drive', available: true };
const monid: Connector = { id: 'https://monid.example/mcp', name: 'Monid MCP', available: false };
const off = { mode: 'off', ids: [] };

/** Claude Code lists connectors through `discover`; Codex lists none of its own. */
function agents(discover: () => Promise<Connector[]> = async () => [docs, drive, monid]): AgentCatalog {
  const adapter = () => ({ async open() { return { async run() { return { status: 'completed' as const, explanation: 'ok' }; } }; } });
  return {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => [], adapter, connectors: discover },
    codex: { product: 'Codex', name: 'Codex', models: () => [], adapter },
  };
}
const claude = { id: 'claude-code', enabled: true, name: 'Claude Code', model: 'default' };

test('connectors start off for the host and for guests', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    expect(await settings.read()).toMatchObject({ agents: [{ id: 'claude-code', connectors: off, guestConnectors: off }, { id: 'codex', connectors: off, guestConnectors: off }] });
    expect(await settings.connectorsFor('claude-code', 'host')).toEqual([]);
    expect(await settings.connectorsFor('claude-code', 'guest')).toEqual([]);
  } finally { await cleanup(folder); }
});

test('the host chooses connectors for themselves and for guests, and keeps them after a restart', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    const saved = await settings.update({ agents: [{ ...claude, connectors: { mode: 'choose', ids: [docs.id, drive.id] }, guestConnectors: { mode: 'choose', ids: [docs.id] } }] });
    expect(saved).toMatchObject({ agents: [{ connectors: { mode: 'choose', ids: [docs.id, drive.id] }, guestConnectors: { mode: 'choose', ids: [docs.id] } }, { connectors: off }] });
    expect(await settings.connectorsFor('claude-code', 'host')).toEqual([docs, drive]);
    expect(await settings.connectorsFor('claude-code', 'guest')).toEqual([docs]);

    expect(JSON.parse(await readFile(join(folder, '.frames', 'agents.json'), 'utf8')).agents['claude-code']).toMatchObject({
      connectors: { mode: 'choose', ids: [docs.id, drive.id] }, guestConnectors: { mode: 'choose', ids: [docs.id] },
    });
    const restarted = (await openAgentSettings(folder, agents())).settings!;
    expect(await restarted.read()).toMatchObject({ agents: [{ connectors: { mode: 'choose', ids: [docs.id, drive.id] }, guestConnectors: { mode: 'choose', ids: [docs.id] } }, {}] });
    expect(await restarted.connectorsFor('claude-code', 'guest')).toEqual([docs]);
  } finally { await cleanup(folder); }
});

test('All allows every connector that is available, and one that needs signing in is never allowed', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'all' }, guestConnectors: { mode: 'all' } }] });
    expect(await settings.connectorsFor('claude-code', 'host')).toEqual([docs, drive]);
    expect(await settings.connectorsFor('claude-code', 'guest')).toEqual([docs, drive]);
    // A ticked connector that has since lost its sign-in stays saved but is not allowed.
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'choose', ids: [docs.id, monid.id] } }] });
    expect(await settings.connectorsFor('claude-code', 'host')).toEqual([docs]);
    expect(await settings.read()).toMatchObject({ agents: [{ connectors: { ids: [docs.id, monid.id] } }, {}] });
  } finally { await cleanup(folder); }
});

test('narrowing the general switch drops the guest choices it no longer allows, and turning it off turns guests off', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'all' }, guestConnectors: { mode: 'choose', ids: [docs.id, drive.id] } }] });
    const narrowed = await settings.update({ agents: [{ ...claude, connectors: { mode: 'choose', ids: [docs.id] } }] });
    expect(narrowed).toMatchObject({ agents: [{ connectors: { mode: 'choose', ids: [docs.id] }, guestConnectors: { mode: 'choose', ids: [docs.id] } }, {}] });
    expect(await settings.connectorsFor('claude-code', 'guest')).toEqual([docs]);

    const closed = await settings.update({ agents: [{ ...claude, connectors: { mode: 'off' } }] });
    expect(closed).toMatchObject({ agents: [{ connectors: off, guestConnectors: off }, {}] });
    // Guests cannot be given more than the host allows, even when both are sent together.
    const greedy = await settings.update({ agents: [{ ...claude, connectors: { mode: 'choose', ids: [docs.id] }, guestConnectors: { mode: 'choose', ids: [docs.id, drive.id] } }] });
    expect(greedy).toMatchObject({ agents: [{ guestConnectors: { mode: 'choose', ids: [docs.id] } }, {}] });
  } finally { await cleanup(folder); }
});

test('a connector choice that is not Off, All or Choose is refused and changes nothing', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'all' } }] });
    const before = await settings.read();
    for (const bad of [{ mode: 'some' }, { mode: 'choose', ids: [7] }, 'all', null]) {
      expect(await settings.update({ agents: [{ ...claude, connectors: bad }] })).toEqual({ problem: 'Choose Off, All or Choose for connectors.' });
      expect(await settings.update({ agents: [{ ...claude, guestConnectors: bad }] })).toEqual({ problem: 'Choose Off, All or Choose for connectors.' });
    }
    expect(await settings.read()).toEqual(before);
  } finally { await cleanup(folder); }
});

test('a save that leaves connectors out keeps them', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents())).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'choose', ids: [docs.id] } }] });
    await settings.update({ agents: [{ ...claude, name: 'Claude' }] });
    expect(await settings.read()).toMatchObject({ agents: [{ name: 'Claude', connectors: { mode: 'choose', ids: [docs.id] } }, {}] });
  } finally { await cleanup(folder); }
});

test('an agent that lists no connectors allows none, and listing never delays reading the settings', async () => {
  const folder = await project();
  try {
    const settings = (await openAgentSettings(folder, agents(() => new Promise<never>(() => {})))).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'all' } }, { id: 'codex', enabled: true, name: 'Codex', model: 'default', connectors: { mode: 'all' } }] });
    expect(await settings.read()).toMatchObject({ agents: [{ connectors: { mode: 'all' } }, { connectors: { mode: 'all' } }] });
    expect(await settings.connectors('codex')).toEqual({ connectors: [] });
    expect(await settings.connectorsFor('codex', 'host')).toEqual([]);
  } finally { await cleanup(folder); }
});

test('a request is answered by the switches as they are once discovery ends, not as they were when it began', async () => {
  const folder = await project();
  try {
    let release = () => {};
    const slow = new Promise<void>(resolve => { release = resolve; });
    const settings = (await openAgentSettings(folder, agents(async () => { await slow; return [docs, drive]; }))).settings!;
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'all' }, guestConnectors: { mode: 'all' } }] });
    const asking = settings.connectorsFor('claude-code', 'guest');
    await settings.update({ agents: [{ ...claude, connectors: { mode: 'off' } }] });
    release();
    expect(await asking).toEqual([]);
  } finally { await cleanup(folder); }
});

test('the host lists an agent’s connectors over HTTP, refreshing on demand, and a failure says so', async () => {
  const folder = await project();
  let listed = 0, failing = false;
  const store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'connectors-test', folder, 'secret', await openAgentSettings(folder, agents(async () => { listed++; if (failing) throw new Error('boom'); return [docs, monid]; })));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = async (query: string) => { const response = await fetch(`${url}/api/agent-settings/connectors?${query}`, { headers: { ...hostHeaders(server), 'X-Frames-Board': store.boardId } }); return { status: response.status, body: await response.json() }; };
  try {
    expect(await get('agent=claude-code')).toEqual({ status: 200, body: { connectors: [docs, monid] } });
    await get('agent=claude-code');
    expect(listed).toBe(1);
    failing = true;
    expect(await get('agent=claude-code&refresh=1')).toEqual({ status: 200, body: { connectors: [docs, monid], problem: 'The agent could not list its connectors.' } });
    expect(listed).toBe(2);
    expect(await get('agent=nobody')).toEqual({ status: 200, body: { connectors: [] } });
  } finally { server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); }
});

/** What the agent's session is told for one request: the context it gets from the host's choices. */
async function sessionSees(switches: Record<string, unknown>, requester: 'host' | 'guest', payload: unknown = { request: { taskId: 'ask', text: 'edit the doc' } }) {
  const folder = await project();
  try {
    const received: unknown[] = [];
    const catalog = agents();
    catalog['claude-code']!.adapter = () => ({ async open() { return { async run(_payload, context) { received.push(context); return { status: 'completed' as const, explanation: 'ok' }; } }; } });
    const adapter = await openAgentSettings(folder, catalog);
    await adapter.settings.update({ agents: [{ ...claude, ...switches }] });
    const session = await adapter.open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' });
    await session.run(payload, { requestId: 'save', taskId: 'ask', requester, call: () => { throw new Error('No board call.'); } });
    return (received[0] as { connectors?: unknown }).connectors;
  } finally { await cleanup(folder); }
}

test('a request from the host is told which connectors it may load and which the agent has but may not use', async () => {
  expect(await sessionSees({ connectors: { mode: 'choose', ids: [docs.id] } }, 'host')).toEqual({ requester: 'host', allowed: [docs], denied: [drive, monid] });
});

test('a guest request is limited to the connectors guests may use, and told none when guests are off', async () => {
  const both = { connectors: { mode: 'all' }, guestConnectors: { mode: 'choose', ids: [drive.id] } };
  expect(await sessionSees(both, 'guest')).toEqual({ requester: 'guest', allowed: [drive], denied: [docs, monid] });
  expect(await sessionSees({ connectors: { mode: 'all' } }, 'guest')).toEqual({ requester: 'guest', allowed: [], denied: [] });
});

test('a request on an agent whose connectors are off carries nothing, and nothing is listed', async () => {
  let listed = 0;
  const folder = await project();
  try {
    const received: object[] = [];
    const catalog = agents(async () => { listed++; return [docs]; });
    catalog['claude-code']!.adapter = () => ({ async open() { return { async run(_payload, context) { received.push(context); return { status: 'completed' as const, explanation: 'ok' }; } }; } });
    const adapter = await openAgentSettings(folder, catalog);
    await adapter.settings.update({ agents: [claude] });
    const session = await adapter.open({ boardId: 'board', agentId: 'agent', name: 'Claude Code' });
    await session.run({ request: { taskId: 'ask', text: 'edit the doc' } }, { requestId: 'save', taskId: 'ask', requester: 'host', call: () => { throw new Error('No board call.'); } });
    expect(received[0]).not.toHaveProperty('connectors');
    expect(listed).toBe(0);
  } finally { await cleanup(folder); }
});

test('a smoke test never asks the agent for its connectors', async () => {
  expect(await sessionSees({ connectors: { mode: 'all' } }, 'host', { scenario: 'discussion' })).toBeUndefined();
});
