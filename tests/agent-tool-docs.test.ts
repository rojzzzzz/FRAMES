import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { MAX_ASSET_BYTES, MAX_DOCUMENT_IMAGES } from '../src/domain/board';
import { AGENT_TOOLS, callAgentTool } from '../src/server/agent';
import { READ_LIMITS } from '../src/server/agent-board-view';
import { ProjectStore } from '../src/server/store';
import { cleanup, project, repository } from './helpers';

const docs = readFileSync(new URL('../docs/agent-tools.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = (name: string) => {
  const start = docs.indexOf(`\n### \`${name}\`\n`);
  if (start < 0) return undefined;
  const rest = docs.slice(start + 1);
  return rest.slice(0, rest.slice(5).search(/\n#{2,3} /) + 5);
};
const properties = (tool: (typeof AGENT_TOOLS)[number]) => tool.inputSchema.properties!;
const count = (value: number) => value.toLocaleString('en-US');
const limitRows = () => new Map([...docs.split('\n## Limits\n')[1].split('\n## ')[0].matchAll(/^\| (?!Limit|---)(.+?) \| (.+?) \|$/gm)].map(row => [row[1], row[2]]));

it('has a section in docs/agent-tools.md for every published tool', () => {
  const missing = AGENT_TOOLS.map(tool => tool.name).filter(name => section(name) === undefined);
  expect(missing).toEqual([]);
});

it('documents every input of each tool, and no input the tool does not take', () => {
  for (const tool of AGENT_TOOLS) {
    const text = section(tool.name)!;
    const documented = new Set([...text.matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap(row => [...row[1].matchAll(/`(\w+)`/g)].map(name => name[1])));
    const published = Object.keys(properties(tool)).filter(name => !['basedOn', 'taskId'].includes(name));
    expect([...documented].sort(), tool.name).toEqual(published.sort());
  }
});

it('documents the limits the code enforces', () => {
  const attachText = properties(AGENT_TOOLS.find(tool => tool.name === 'attach_asset')!).text;
  const rows = limitRows();
  const expected: Record<string, string> = {
    'Outline page': `${READ_LIMITS.outlinePage} entries`,
    'Search results per page': `${READ_LIMITS.searchPage}`,
    'IDs per `read_objects` call': `${READ_LIMITS.readIds}`,
    'Serialized JSON per `read_objects` page': `${READ_LIMITS.readPageBytes / 1_000_000} MB`,
    'Document source returned per object': `${count(READ_LIMITS.sourceChars)} characters`,
    'Board commands per write call (including generated commands)': `${properties(AGENT_TOOLS.find(tool => tool.name === 'apply_changes')!).commands.maxItems}`,
    'Characters per `read_document` call': `${count(READ_LIMITS.rangeChars)} by default; up to ${count(READ_LIMITS.sourceChars)}`,
    'Matches per `search_document` call': `${READ_LIMITS.searchMatches}`,
    'Inline text for `attach_asset`': `${count(attachText.maxLength!)} characters`,
    'File for `attach_asset`': `${MAX_ASSET_BYTES / 1_000_000} MB`,
  };
  expect(Object.fromEntries(rows)).toEqual(expected);
});

it('documents the limits in the tool sections and the board_info example', async () => {
  expect(section('read_objects')).toContain(`| \`ids\` | 1 to ${READ_LIMITS.readIds} object or connector IDs`);
  expect(section('search_board')).toContain('1 to 200 characters');
  expect(section('search_document')).toContain('1 to 500 characters');
  expect(section('apply_changes')).toContain('Up to 500 of');
  expect(docs).toContain(`up to ${MAX_DOCUMENT_IMAGES} images`);
  const folder = await project('Tool docs ');
  try {
    const store = await ProjectStore.open(folder);
    const info = await callAgentTool(store, 'Planner', { requestId: 'r1', tool: 'board_info', arguments: {} });
    const example = JSON.parse(section('board_info')!.match(/```json\n([\s\S]*?)```/)![1].replace(/…/g, 'x'));
    expect(example.limits).toEqual((info.body as { limits: unknown }).limits);
  } finally { await cleanup(folder); }
});

it('links in CONTEXT.md all point at files that exist', () => {
  const context = readFileSync(resolve(repository, 'CONTEXT.md'), 'utf8');
  const targets = [...context.matchAll(/\]\(([^)\s]+)\)/g)].map(link => link[1]).filter(target => !/^[a-z]+:/.test(target));
  expect(targets.length).toBeGreaterThan(10);
  expect(targets.filter(target => !existsSync(resolve(dirname(fileURLToPath(new URL('../CONTEXT.md', import.meta.url))), target.split('#')[0]))), 'missing files').toEqual([]);
});
