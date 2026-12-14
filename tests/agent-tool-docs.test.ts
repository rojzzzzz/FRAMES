import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { MAX_ASSET_BYTES, MAX_DOCUMENT_IMAGES } from '../src/domain/board';
import { AGENT_TOOLS, callAgentTool } from '../src/server/agent';
import type { Schema } from '../src/server/agent-schema';
import { READ_LIMITS, SHARED_READ_CHARS } from '../src/server/agent-board-view';
import { ProjectStore } from '../src/server/store';
import { must, cleanup, project, repository  } from './helpers';

const docs = readFileSync(new URL('../docs/agent-tools.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = (name: string) => {
  const start = docs.indexOf(`\n### \`${name}\`\n`);
  if (start < 0) return undefined;
  const rest = docs.slice(start + 1);
  return rest.slice(0, rest.slice(5).search(/\n#{2,3} /) + 5);
};
const properties = (tool: (typeof AGENT_TOOLS)[number]) => tool.inputSchema.properties!;
const count = (value: number) => value.toLocaleString('en-US');
const limitRows = () => new Map([...must(must(docs.split('\n## Limits\n')[1], 'docs.split(\'\\n## Limits\\n\')[1]').split('\n## ')[0], 'nested array entry').matchAll(/^\| (?!Limit|---)(.+?) \| (.+?) \|$/gm)].map(row => [row[1], row[2]]));

it('has a section in docs/agent-tools.md for every published tool', () => {
  const missing = AGENT_TOOLS.map(tool => tool.name).filter(name => section(name) === undefined);
  expect(missing).toEqual([]);
});

it('documents every input of each tool, and no input the tool does not take', () => {
  for (const tool of AGENT_TOOLS) {
    const text = section(tool.name)!;
    const documented = new Set([...text.matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap(row => [...must(row[1], 'row[1]').matchAll(/`(\w+)`/g)].map(name => name[1])));
    const published = Object.keys(properties(tool)).filter(name => !['basedOn', 'taskId'].includes(name));
    expect([...documented].sort(), tool.name).toEqual(published.sort());
  }
});

it('documents the limits the code enforces', () => {
  const attachText = must(properties(AGENT_TOOLS.find(tool => tool.name === 'attach_asset')!)['text'], 'properties(AGENT_TOOLS.find(tool => tool.name === \'attach_asset\')!).text');
  const rows = limitRows();
  const expected: Record<string, string> = {
    'Outline page': `${READ_LIMITS.outlinePage} entries`,
    'Search results per page': `${READ_LIMITS.searchPage}`,
    'IDs per `read_objects` call': `${READ_LIMITS.readIds}`,
    'Serialized JSON per `read_objects` page': `${READ_LIMITS.readPageBytes / 1_000_000} MB`,
    'Document source returned per object': `${count(READ_LIMITS.sourceChars)} characters`,
    'Shared values returned per HTML card': `${count(SHARED_READ_CHARS)} characters of JSON`,
    'Board commands per write call (including generated commands)': `${must(properties(AGENT_TOOLS.find(tool => tool.name === 'apply_changes')!)['commands'], 'properties(AGENT_TOOLS.find(tool => tool.name === \'apply_cha').maxItems}`,
    'Characters per `read_document` call': `${count(READ_LIMITS.rangeChars)} by default; up to ${count(READ_LIMITS.sourceChars)}`,
    'Matches per `search_document` call': `${READ_LIMITS.searchMatches}`,
    'Inline text for `attach_asset`': `${count(attachText.maxLength!)} characters`,
    'File for `attach_asset`': `${MAX_ASSET_BYTES / 1_000_000} MB`,
  };
  expect(Object.fromEntries(rows)).toEqual(expected);
});

const tool = (name: string) => AGENT_TOOLS.find(item => item.name === name)!;
const row = (name: string, input: string) => section(name)!.split('\n').find(line => line.startsWith(`| \`${input}\` |`)) ?? '';

it('documents the limits in the tool sections and the board_info example', async () => {
  const query = (name: string) => must(properties(tool(name))['query'], 'properties(tool(name)).query').maxLength!;
  expect(row('read_objects', 'ids')).toContain(`1 to ${must(properties(tool('read_objects'))['ids'], 'properties(tool(\'read_objects\')).ids').maxItems} object or connector IDs`);
  expect(row('search_board', 'query')).toContain(`1 to ${query('search_board')} characters`);
  expect(row('search_document', 'query')).toContain(`1 to ${query('search_document')} characters`);
  expect(row('apply_changes', 'commands')).toContain(`Up to ${must(properties(tool('apply_changes'))['commands'], 'properties(tool(\'apply_changes\')).commands').maxItems} of`);
  expect(docs).toContain(`up to ${MAX_DOCUMENT_IMAGES} images`);
  const folder = await project('Tool docs ');
  try {
    const store = await ProjectStore.open(folder);
    const info = await callAgentTool(store, 'Planner', { requestId: 'r1', tool: 'board_info', arguments: {} });
    const example = JSON.parse(must(section('board_info')!.match(/```json\n([\s\S]*?)```/)![1], 'section(\'board_info\')!.match(/```json\\n([\\s\\S]*?)```/)![1]').replace(/…/g, 'x'));
    expect(example.limits).toEqual((info.body as { limits: unknown }).limits);
  } finally { await cleanup(folder); }
});

/** Every maxLength and maxItems a tool publishes, with where it applies. */
const publishedLimits = (schema: Schema, at = ''): [string, number][] => [
  ...(schema.maxLength === undefined ? [] : [[at, schema.maxLength] as [string, number]]),
  ...(schema.maxItems === undefined ? [] : [[at, schema.maxItems] as [string, number]]),
  ...Object.entries(schema.properties ?? {}).flatMap(([key, item]) => publishedLimits(item, key)),
  ...(schema.items ? publishedLimits(schema.items, at) : []),
];

it('names every maxLength and maxItems a tool publishes in its own section', () => {
  const missing = AGENT_TOOLS.flatMap(item => publishedLimits(item.inputSchema)
    .filter(([, limit]) => ![String(limit), count(limit)].some(form => new RegExp(`(?<![\\d,])${form}(?!,?\\d)`).test(section(item.name)!)))
    .map(([at, limit]) => `${item.name} ${at} ${limit}`));
  expect(missing).toEqual([]);
});

it('says how the limits that are not enforced, or are counted differently, behave', () => {
  expect(row('read_guide', 'name')).toContain('longer than 64 characters');
  expect(row('read_guide', 'name')).toContain('`not_found`');
  expect(row('search_board', 'query')).toContain('counted as characters');
  expect(row('search_document', 'query')).toContain('counted as UTF-16 units');
  expect(docs).toContain('Lines end at `\\n`.');
});

it('links in CONTEXT.md all point at files that exist', () => {
  const context = readFileSync(resolve(repository, 'CONTEXT.md'), 'utf8');
  const targets = [...context.matchAll(/\]\(([^)\s]+)\)/g)].map(link => must(link[1], 'link target')).filter(target => !/^[a-z]+:/.test(must(target, 'target')));
  expect(targets.length).toBeGreaterThan(10);
  expect(targets.filter(target => !existsSync(resolve(dirname(fileURLToPath(new URL('../CONTEXT.md', import.meta.url))), must(target.split('#')[0], 'target.split(\'#\')[0]')))), 'missing files').toEqual([]);
});
