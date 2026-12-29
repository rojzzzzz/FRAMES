import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { findRunningHost } from './host-lock.ts';
import { fileSink, HostLog } from './host-log.ts';

export async function serveMcp(project: string, agentName?: string, hostInstance?: string) {
  const log = new HostLog(fileSink(project));
  const server = new Server({ name: 'frames', version: '0.1.0' }, { capabilities: { tools: {} } });
  const unavailable = {
    error: { code: 'host_unavailable', message: 'Open this project board with frames and try again.', details: { project } },
  };
  const noReply = {
    error: { code: 'host_error', message: 'The board did not reply. Check the board before trying again: the change may have been saved.' },
  };
  const restarted = { ok: false, payload: { error: { code: 'host_restarted', message: 'FRAMES restarted. Reconnect to the board.' } } };
  const secretFile = join(project, '.frames', 'agent-secret');
  async function request(path: string, body?: string) {
    // Read before checking the host so a delayed call from a managed agent cannot adopt a new host's secret.
    const secret = await readFile(secretFile, 'utf8').then(value => value.trim(), () => undefined);
    const host = await findRunningHost(project);
    if (!host) return;
    if (hostInstance !== undefined && host.instanceId !== hostInstance) return restarted;
    if (!secret) return;
    hostInstance ??= host.instanceId;
    const send = async (url: string) => {
      const response = await fetch(new URL(path, url), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          'X-Frames-Agent': encodeURIComponent(agentName ?? server.getClientVersion()?.name ?? 'MCP agent'),
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid FRAMES response.');
      if (!response.ok) {
        const error = 'error' in payload ? payload.error : undefined;
        if (!error || typeof error !== 'object' || !('code' in error) || !('message' in error)) {
          return { ok: false, payload: { error: { code: 'host_error', message: 'The FRAMES host could not complete the request.' } } };
        }
      }
      return { ok: response.ok, payload: payload as Record<string, unknown> };
    };
    try {
      return await send(host.url);
    } catch (error) {
      log.error('sending an agent call to the host', error);
      // Retry on the same host with the same request ID and credential.
      const next = await findRunningHost(project);
      if (!next) return { ok: false, payload: noReply };
      if (next.instanceId !== hostInstance) return restarted;
      return send(next.url).catch((error: unknown) => { log.error('retrying an agent call', error); return { ok: false, payload: noReply }; });
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const result = await request('api/agent/tools');
    if (!result?.ok) {
      const payload = result?.payload ?? unavailable;
      const error = payload.error;
      const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : 'Could not list FRAMES tools.';
      throw new McpError(ErrorCode.InternalError, message, payload);
    }
    return result.payload as { tools: Tool[] };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const result = await request('api/agent/call', JSON.stringify({
      requestId: randomUUID(), tool: params.name, arguments: params.arguments ?? {},
    }));
    const payload: Record<string, unknown> = result?.payload ?? unavailable;
    const visual = params.name === 'view_object' && result?.ok && payload['image'] && typeof payload['image'] === 'object'
      ? payload['image'] as { data: string; mimeType: string; width: number; height: number } : undefined;
    const metadata = visual ? { ...payload, image: { mimeType: visual.mimeType, width: visual.width, height: visual.height } } : payload;
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(metadata) }, ...(visual ? [{ type: 'image' as const, data: visual.data, mimeType: visual.mimeType }] : [])],
      structuredContent: metadata,
      ...(result?.ok ? {} : { isError: true }),
    };
  });

  // Closing stdin ends the stdio session, including when the client exits.
  process.stdin.once('end', () => { void server.close(); });
  await server.connect(new StdioServerTransport());
}
