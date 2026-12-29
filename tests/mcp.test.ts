import { it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { cleanup, project, repository } from './helpers';

const body = async (request: IncomingMessage) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  return JSON.parse(text) as { requestId: string };
};

/** A host that drops the connection on chosen agent calls, as a lost response would. */
async function flakyHost(folder: string, dropCalls: number, result: object = { revision: 1, created: {} }, hostDelayMs = 0, instanceId = 'host-1') {
  const requestIds: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- test server; a throwing handler fails the test by timing out.
  const server = createServer(async (request, response) => {
    if (request.url === '/api/host') {
      await delay(hostDelayMs);
      response.end(JSON.stringify({ app: 'frames', instanceId, boardId: 'board-1' }));
    } else if (request.url === '/api/agent/call') {
      const { requestId } = await body(request);
      requestIds.push(requestId);
      if (requestIds.length <= dropCalls) request.socket.destroy();
      else response.end(JSON.stringify(result));
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await mkdir(join(folder, '.frames'), { recursive: true });
  await writeFile(join(folder, '.frames', 'agent-secret'), 'secret');
  await writeFile(join(folder, '.frames', 'server.lock'), JSON.stringify({ pid: process.pid, instanceId, url, guarded: true }));
  return { requestIds, close: () => new Promise(resolve => server.close(resolve)) };
}

async function connectMcp(folder: string, args: string[] = []) {
  const client = new Client({ name: 'MCP Planner', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [join(repository, 'bin', 'frames.mjs'), 'mcp', '--project', folder, ...args], stderr: 'pipe',
  });
  await client.connect(transport);
  return { client, close: () => transport.close() };
}

async function callThroughMcp(folder: string, tool = 'add_objects', args?: string[]) {
  const mcp = await connectMcp(folder, args);
  try {
    return await mcp.client.callTool({ name: tool, arguments: tool === 'view_object' ? { id: 'picture' } : { basedOn: 0, objects: [] } });
  } finally {
    await mcp.close();
  }
}

it('keeps MCP calls on the host they started with, even when a managed agent starts MCP late', async () => {
  const folder = await project('MCP restart ');
  const first = await flakyHost(folder, 0);
  const mcp = await connectMcp(folder);
  try {
    const write = () => mcp.client.callTool({ name: 'add_objects', arguments: { basedOn: 0, objects: [] } });
    expect((await write()).isError).toBeFalsy();
    const second = await flakyHost(folder, 0, undefined, 0, 'host-2');
    try {
      const refused = { isError: true, structuredContent: { error: { code: 'host_restarted', message: 'FRAMES restarted. Reconnect to the board.' } } };
      expect(await write()).toMatchObject(refused);
      expect(await callThroughMcp(folder, 'add_objects', ['--host-instance', 'host-1'])).toMatchObject(refused);
      expect(second.requestIds).toEqual([]);
      expect((await callThroughMcp(folder, 'add_objects', ['--host-instance', 'host-2'])).isError).toBeFalsy();
    } finally { await second.close(); }
  } finally { await mcp.close(); await first.close(); await cleanup(folder); }
});

it('delivers visual pixels as an MCP image block without repeating the base64 in model text', async () => {
  const folder = await project('MCP image ');
  const host = await flakyHost(folder, 0, { revision: 3, id: 'picture', image: { data: 'cGl4ZWxz', mimeType: 'image/png', width: 4, height: 2 }, mapping: { origin: { x: 10, y: 20 } } });
  try {
    const result = await callThroughMcp(folder, 'view_object');
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ revision: 3, id: 'picture', image: { mimeType: 'image/png', width: 4, height: 2 }, mapping: { origin: { x: 10, y: 20 } } }) },
      { type: 'image', data: 'cGl4ZWxz', mimeType: 'image/png' },
    ]);
    expect(JSON.stringify(result.structuredContent)).not.toContain('cGl4ZWxz');
  } finally { await host.close(); await cleanup(folder); }
});

it('retries a lost reply from the running board with the same request ID, so the change applies once', async () => {
  const folder = await project('MCP lost reply ');
  const host = await flakyHost(folder, 1);
  try {
    const result = await callThroughMcp(folder);
    expect(result.isError).toBeFalsy();
    expect(host.requestIds).toHaveLength(2);
    expect(host.requestIds[1]).toBe(host.requestIds[0]);
  } finally {
    await host.close();
    await cleanup(folder);
  }
});

// A PC busy building or testing can leave the board a second behind; calling that "no board is open" sends the agent off.
it('reaches a running board that is slow to say who it is, as on a busy PC', async () => {
  const folder = await project('MCP slow host ');
  const host = await flakyHost(folder, 0, undefined, 1_000);
  try {
    const result = await callThroughMcp(folder);
    expect(result.structuredContent).toEqual({ revision: 1, created: {} });
    expect(host.requestIds).toHaveLength(1);
  } finally {
    await host.close();
    await cleanup(folder);
  }
});

it('says the board did not reply, rather than that no board is running, when every reply is lost', async () => {
  const folder = await project('MCP no reply ');
  const host = await flakyHost(folder, 2);
  try {
    const result = await callThroughMcp(folder);
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'host_error' } } });
  } finally {
    await host.close();
    await cleanup(folder);
  }
});
