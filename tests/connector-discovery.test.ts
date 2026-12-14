import { expect, test } from 'vitest';
import { connectorCache, parseClaudeConnectors, parseCodexConnectors } from '../src/server/connector-discovery';

// Recorded from Claude Code 2.1.346 `claude mcp list` (docs/reviews/lk-01/claude-discovery.txt), plus a plugin server and a failed one.
const claudeOutput = `Checking MCP server health…

plugin:openseo:openseo: https://mcp.openseo.so/mcp (HTTP) - √ Connected
claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - √ Connected
claude.ai Google Docs: https://docsmcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - √ Connected
claude.ai Monid MCP: https://mcp.monid.ai/v1 - ! Needs authentication
claude.ai Figma: https://mcp.figma.com/mcp - ✗ Failed to connect
local: node server.js - √ Connected
`;

test('Claude Code connectors are the claude.ai entries, available only when connected', () => {
  expect(parseClaudeConnectors(claudeOutput)).toEqual([
    { id: 'https://api.anthropic.com/v1/pages/mcp', name: 'Claude Docs', available: true },
    { id: 'https://docsmcp.googleapis.com/mcp/v1', name: 'Google Docs', available: true },
    { id: 'https://drivemcp.googleapis.com/mcp/v1', name: 'Google Drive', available: true },
    { id: 'https://mcp.monid.ai/v1', name: 'Monid MCP', available: false },
    { id: 'https://mcp.figma.com/mcp', name: 'Figma', available: false },
  ]);
});

test('output with no connectors lists none', () => {
  expect(parseClaudeConnectors('No MCP servers configured.\n')).toEqual([]);
  expect(parseClaudeConnectors('')).toEqual([]);
});

// Recorded from Codex 0.177.4 `app/installed` (docs/reviews/lk-01/codex.json).
test('Codex connectors are its installed apps, by id and runtime name, sorted by name', () => {
  const installed = { apps: [
    { id: 'connector_5f3c8c41a1e54ad7a76272c89e2554fa', runtimeName: 'Google Drive', enabled: false, callable: false },
    { id: 'asdk_app_6a3293e129088191abf0875820e839da', runtimeName: 'Higgsfield', enabled: false, callable: false },
    { id: 'connector_2128aebfecb84f64a069897515042a44', runtimeName: 'Gmail', enabled: false, callable: false },
    { runtimeName: 'No id' },
  ] };
  expect(parseCodexConnectors(installed)).toEqual([
    { id: 'connector_2128aebfecb84f64a069897515042a44', name: 'Gmail', available: true },
    { id: 'connector_5f3c8c41a1e54ad7a76272c89e2554fa', name: 'Google Drive', available: true },
    { id: 'asdk_app_6a3293e129088191abf0875820e839da', name: 'Higgsfield', available: true },
  ]);
  expect(parseCodexConnectors('nothing')).toEqual([]);
});

const doc = { id: 'a', name: 'Google Docs', available: true };

test('a list is asked once and kept until it is refreshed', async () => {
  let asked = 0;
  const cache = connectorCache(async () => { asked++; return [doc]; }, { timeoutMs: 1000 });
  expect(await cache.get()).toEqual({ connectors: [doc] });
  expect(await cache.get()).toEqual({ connectors: [doc] });
  expect(asked).toBe(1);
  await cache.get({ refresh: true });
  expect(asked).toBe(2);
});

test('simultaneous requests share one discovery', async () => {
  let asked = 0;
  const cache = connectorCache(async () => { asked++; return [doc]; }, { timeoutMs: 1000 });
  await Promise.all([cache.get(), cache.get(), cache.get({ refresh: true })]);
  expect(asked).toBe(1);
});

test('a list older than its lifetime is asked again', async () => {
  let now = 0, asked = 0;
  const cache = connectorCache(async () => { asked++; return [doc]; }, { timeoutMs: 1000, lifetimeMs: 100, now: () => now });
  await cache.get();
  now = 99; await cache.get();
  now = 101; await cache.get();
  expect(asked).toBe(2);
});

test('an agent that does not answer in time yields no connectors and a problem, then recovers when refreshed', async () => {
  let stuck = true;
  const cache = connectorCache(() => stuck ? new Promise<never>(() => {}) : Promise.resolve([doc]), { timeoutMs: 20 });
  expect(await cache.get()).toEqual({ connectors: [], problem: 'The agent did not list its connectors in time.' });
  stuck = false;
  expect(await cache.get({ refresh: true })).toEqual({ connectors: [doc] });
});

test('a failure is remembered briefly, so each ask does not wait out the timeout again', async () => {
  let now = 0, asked = 0;
  const cache = connectorCache(async () => { asked++; throw new Error('boom'); }, { timeoutMs: 1000, failureLifetimeMs: 30_000, now: () => now });
  const failure = { connectors: [], problem: 'The agent could not list its connectors.' };
  expect(await cache.get()).toEqual(failure);
  now = 29_999; expect(await cache.get()).toEqual(failure);
  expect(asked).toBe(1);
  expect(await cache.get({ refresh: true })).toEqual(failure);
  expect(asked).toBe(2);
  now = 60_000; await cache.get();
  expect(asked).toBe(3);
});

test('a failed discovery keeps the last good list and says so', async () => {
  let fail = false;
  const cache = connectorCache(async () => { if (fail) throw new Error('boom'); return [doc]; }, { timeoutMs: 1000 });
  await cache.get();
  fail = true;
  expect(await cache.get({ refresh: true })).toEqual({ connectors: [doc], problem: 'The agent could not list its connectors.' });
  expect(await connectorCache(async () => { throw new Error('boom'); }, { timeoutMs: 1000 }).get()).toEqual({ connectors: [], problem: 'The agent could not list its connectors.' });
});
