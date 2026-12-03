import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, project, repository, startHost } from '../helpers';
import { node } from './canvas';

test('an MCP client discovers the board tools and adds a note seen in the browser', async ({ page }) => {
  const folder = await project('MCP board ');
  const client = new Client({ name: 'MCP Planner', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(repository, 'bin', 'frames.mjs'), 'mcp'],
    cwd: folder,
    stderr: 'pipe',
  });
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder);
    await page.goto(host.url);
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['board_info', 'add_objects']));
    const info = await client.callTool({ name: 'board_info' });
    expect(info.structuredContent).toMatchObject({ revision: 0, you: { name: 'MCP Planner' } });
    const note = await client.callTool({
      name: 'add_objects',
      arguments: { basedOn: 0, objects: [{ ref: 'note', type: 'note', text: 'A note from MCP', x: 40, y: 40 }] },
    });
    expect(note.isError).toBeFalsy();
    const result = note.structuredContent as { created: { note: string }; revision: number };
    expect(result.revision).toBe(1);
    await expect(node(page, result.created.note)).toHaveText('A note from MCP');

    const boardFile = join(folder, '.frames', 'board.json');
    await rename(boardFile, boardFile + '.backup');
    await mkdir(boardFile);
    const failedSave = await client.callTool({
      name: 'add_objects',
      arguments: { basedOn: 1, objects: [{ type: 'note', text: 'A note that could not save', x: 400, y: 40 }] },
    });
    expect(failedSave).toMatchObject({ isError: true, structuredContent: { error: { code: 'host_error' } } });
  } finally {
    await transport.close();
    await host?.stop();
    await cleanup(folder);
  }
});

test('a running MCP session reconnects after the project host restarts on a different port', async () => {
  const folder = await project('MCP restart ');
  const client = new Client({ name: 'Default MCP name', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(repository, 'bin', 'frames.mjs'), 'mcp', '--project', folder, '--name', 'Planificación'],
    cwd: repository,
    stderr: 'pipe',
  });
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  let otherHost: Awaited<ReturnType<typeof startHost>> | undefined;
  let otherFolder: string | undefined;
  try {
    await client.connect(transport);
    await expect(client.listTools()).rejects.toMatchObject({ data: { error: { code: 'host_unavailable' } } });
    const offline = await client.callTool({ name: 'board_info' });
    expect(offline).toMatchObject({ isError: true, structuredContent: { error: { code: 'host_unavailable' } } });

    host = await startHost(folder);
    const first = await client.callTool({ name: 'board_info' });
    expect(first.structuredContent).toMatchObject({ revision: 0, you: { name: 'Planificación' } });
    const boardId = (first.structuredContent as { boardId?: string } | undefined)?.boardId;
    expect(typeof boardId).toBe('string');
    const oldPort = new URL(host.url).port;
    await host.stop();

    // Occupy the previous address to force a different port for this project.
    otherFolder = await project('Other MCP board ');
    otherHost = await startHost(otherFolder, ['--port', oldPort]);
    host = await startHost(folder);
    expect(host.url).not.toBe(otherHost.url);
    const { tools } = await client.listTools();
    expect(tools.some(tool => tool.name === 'board_info')).toBe(true);
    const second = await client.callTool({ name: 'board_info' });
    expect(second.structuredContent).toMatchObject({ boardId, you: { name: 'Planificación' } });

    const invalid = await client.callTool({ name: 'add_objects', arguments: {} });
    expect(invalid).toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_arguments' } } });
    expect(invalid.content).toEqual([{ type: 'text', text: JSON.stringify(invalid.structuredContent) }]);
  } finally {
    await transport.close();
    await host?.stop();
    await otherHost?.stop();
    if (otherFolder) await cleanup(otherFolder);
    await cleanup(folder);
  }
});
