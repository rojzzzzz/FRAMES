import { expect, test } from './fixtures';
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
    await page.goto(host.browserUrl);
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

test('after the project host restarts, an MCP session is refused and a new one finds the board on its new port', async () => {
  const folder = await project('MCP restart ');
  const session = () => ({
    client: new Client({ name: 'Default MCP name', version: '1.0.0' }),
    transport: new StdioClientTransport({
      command: process.execPath,
      args: [join(repository, 'bin', 'frames.mjs'), 'mcp', '--project', folder, '--name', 'Planificación'],
      cwd: repository,
      stderr: 'pipe',
    }),
  });
  const { client, transport } = session(), reconnected = session();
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
    const refused = { error: { code: 'host_restarted', message: 'FRAMES restarted. Reconnect to the board.' } };
    await expect(client.listTools()).rejects.toMatchObject({ data: refused });
    expect(await client.callTool({ name: 'board_info' })).toMatchObject({ isError: true, structuredContent: refused });

    await reconnected.client.connect(reconnected.transport);
    const { tools } = await reconnected.client.listTools();
    expect(tools.some(tool => tool.name === 'board_info')).toBe(true);
    const second = await reconnected.client.callTool({ name: 'board_info' });
    expect(second.structuredContent).toMatchObject({ boardId, you: { name: 'Planificación' } });

    const invalid = await reconnected.client.callTool({ name: 'add_objects', arguments: {} });
    expect(invalid).toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_arguments' } } });
    expect(invalid.content).toEqual([{ type: 'text', text: JSON.stringify(invalid.structuredContent) }]);
  } finally {
    await transport.close();
    await reconnected.transport.close();
    await host?.stop();
    await otherHost?.stop();
    if (otherFolder) await cleanup(otherFolder);
    await cleanup(folder);
  }
});

test('an MCP agent finds, reads and edits one line of a 270 KB HTML app, and the board shows it', async ({ page }) => {
  const folder = await project('MCP large document ');
  const client = new Client({ name: 'MCP Editor', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(repository, 'bin', 'frames.mjs'), 'mcp'], cwd: folder, stderr: 'pipe' });
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result.structuredContent)).toBeFalsy();
    return result.structuredContent as any;
  };
  try {
    host = await startHost(folder);
    await page.goto(host.browserUrl);
    await client.connect(transport);
    const rows = Array.from({ length: 3400 }, (_, i) => `<p class="row">Row ${i} ${'x'.repeat(60)}</p>`);
    rows[1500] = '<h1 id="logo" style="margin:0">Acme Logo</h1>';
    const html = `<!doctype html><title>Large</title>\n${rows.join('\n')}\n`;
    expect(html.length).toBeGreaterThan(270_000);
    const attached = await call('attach_asset', { basedOn: 0, name: 'large.html', text: html });
    const id = attached.objectId as string;
    await expect(node(page, id)).toBeVisible();

    const found = await call('search_document', { id, query: 'id="logo"' });
    expect(found).toMatchObject({ count: 1, matches: [{ line: 1502 }] });
    const part = await call('read_document', { id, startLine: 1502, endLine: 1502 });
    expect(part.source).toBe('<h1 id="logo" style="margin:0">Acme Logo</h1>\n');
    console.log(`document ${part.totalChars} chars: search + range read returned ${JSON.stringify(found).length + JSON.stringify(part).length} chars`);
    const edit = await call('edit_document', { basedOn: attached.revision, id, edits: [{ old: 'style="margin:0"', new: 'style="margin:0 0 32px"' }] });
    expect(edit).toMatchObject({ objectId: id, revision: attached.revision + 1, edits: 1 });

    await expect(node(page, id).frameLocator('iframe').locator('#logo')).toHaveAttribute('style', 'margin:0 0 32px');
  } finally {
    await transport.close();
    await host?.stop();
    await cleanup(folder);
  }
});
