import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, project, repository, startHost } from './helpers';

it('installs the guides on start, and an MCP agent lists and opens one with read_guide', async () => {
  const folder = await project('Guides MCP ');
  const client = new Client({ name: 'MCP Planner', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(repository, 'bin', 'frames.mjs'), 'mcp', '--project', folder], stderr: 'pipe' });
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder);
    const skill = await readFile(join(folder, '.frames', 'guides', 'skills', 'large-documents', 'SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\r?\nname: large-documents\r?\ndescription: /);
    expect(await readFile(join(folder, '.frames', 'AGENTS.md'), 'utf8')).toContain('- large-documents: ');
    await client.connect(transport);
    expect((await client.listTools()).tools.map(tool => tool.name)).toContain('read_guide');
    const listed = await client.callTool({ name: 'read_guide' });
    expect(listed.structuredContent).toMatchObject({ guides: expect.arrayContaining([expect.objectContaining({ name: 'large-documents' })]) });
    const opened = await client.callTool({ name: 'read_guide', arguments: { name: 'large-documents' } });
    expect(opened.structuredContent).toMatchObject({ name: 'large-documents', content: expect.stringContaining('edit_document') });
  } finally {
    await transport.close();
    await host?.stop();
    await cleanup(folder);
  }
});
