import { afterAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { callAgentTool, AGENT_TOOLS } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const folders: string[] = [];
afterAll(async () => { for (const folder of folders) await cleanup(folder); });
const store = (async () => { const folder = await project('Tool schema '); folders.push(folder); return ProjectStore.open(folder); })();
let count = 0;
const call = async (tool: string, args: unknown) => (await callAgentTool(await store, 'Planner', { requestId: 'r' + count++, tool, arguments: args }));

const generic = 'Check the tool schema for this argument.';
const bad = (path: string, message: string) => ({ status: 400, body: { error: { code: 'invalid_arguments',
  ...(message === generic ? {} : { message: `${path}: ${message}` }), details: { path } } } });
const big = (message: string, details: object) => ({ status: 413, body: { error: { code: 'too_large', message, details } } });
const id = 'doc-1';

it('publishes the same tool schemas agents saw before the schema was defined once', () => {
  expect(JSON.parse(JSON.stringify(AGENT_TOOLS))).toEqual(JSON.parse(readFileSync(new URL('./fixtures/agent-tools.json', import.meta.url), 'utf8')));
});

it('tells agents where create_diagram puts the diagram and which way it flows', () => {
  expect(AGENT_TOOLS.find(tool => tool.name === 'create_diagram')!.description).toBe(
    'Create a diagram of connected nodes, laid out by the host, with an optional section, in one change. '
    + '`direction`: `right` (default) or `down`. '
    + '`at`: the top-left corner; by default 80 units right of the rightmost object, at y 40. Pass it to place the diagram beside related work.');
});

const readCases: [string, unknown, number, string, string][] = [
  ['board_info', { x: 1 }, 0, 'arguments', 'board_info takes an empty arguments object.'],
  ['board_info', null, 0, 'arguments', 'board_info takes an empty arguments object.'],
  ['board_outline', null, 0, 'arguments', 'Send an arguments object.'],
  ['board_outline', [], 0, 'arguments', 'Send an arguments object.'],
  ['board_outline', { bogus: 1 }, 0, 'arguments/bogus', 'This tool does not accept that argument.'],
  ['board_outline', { within: 5 }, 0, 'arguments/within', 'Send a section or group ID.'],
  ['board_outline', { within: 'bad id!' }, 0, 'arguments/within', 'Send a section or group ID.'],
  ['board_outline', { cursor: 'x'.repeat(81) }, 0, 'arguments/cursor', 'Use the continuation returned by this tool.'],
  ['board_outline', { cursor: 5 }, 0, 'arguments/cursor', 'Use the continuation returned by this tool.'],
  ['board_outline', { limit: 0 }, 0, 'arguments/limit', 'Send a limit from 1 to 200.'],
  ['board_outline', { limit: 201 }, 0, 'arguments/limit', 'Send a limit from 1 to 200.'],
  ['board_outline', { limit: 1.5 }, 0, 'arguments/limit', 'Send a limit from 1 to 200.'],
  ['board_outline', { limit: '3' }, 0, 'arguments/limit', 'Send a limit from 1 to 200.'],
  ['board_outline', { cursor: 5, limit: 0 }, 0, 'arguments/cursor', 'Use the continuation returned by this tool.'],
  ['board_outline', { within: 'bad!', cursor: 5 }, 0, 'arguments/within', 'Send a section or group ID.'],
  ['board_outline', { limit: 0, bogus: 1 }, 0, 'arguments/bogus', 'This tool does not accept that argument.'],
  ['read_objects', {}, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: [] }, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: 'a' }, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: Array.from({ length: 51 }, (_, i) => 'o' + i) }, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: ['a', 1] }, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: ['a b'] }, 0, 'arguments/ids', 'Send 1 to 50 object or connector IDs.'],
  ['read_objects', { ids: ['a'], cursor: 5 }, 0, 'arguments/cursor', 'Use the continuation returned by this tool.'],
  ['search_board', {}, 0, 'arguments/query', 'Send a query of 1 to 200 characters.'],
  ['search_board', { query: '' }, 0, 'arguments/query', 'Send a query of 1 to 200 characters.'],
  ['search_board', { query: 7 }, 0, 'arguments/query', 'Send a query of 1 to 200 characters.'],
  ['search_board', { query: 'a'.repeat(201) }, 0, 'arguments/query', 'Send a query of 1 to 200 characters.'],
  ['search_board', { query: '😀'.repeat(201) }, 0, 'arguments/query', 'Send a query of 1 to 200 characters.'],
  ['search_board', { query: 'a', limit: 51 }, 0, 'arguments/limit', 'Send a limit from 1 to 50.'],
  ['read_document', {}, 0, 'arguments/id', 'Send a document ID.'],
  ['read_document', { id: 'bad id' }, 0, 'arguments/id', 'Send a document ID.'],
  ['read_document', { id, outline: 'yes' }, 0, 'arguments/outline', 'Send true or false.'],
  ['read_document', { id, outline: true, offset: 0 }, 0, 'arguments/outline', 'Send outline alone, or a range (startLine, endLine, offset, length) without outline.'],
  ['read_document', { id, outline: true, offset: -1 }, 0, 'arguments/outline', 'Send outline alone, or a range (startLine, endLine, offset, length) without outline.'],
  ['read_document', { id, outline: true, length: 'x' }, 0, 'arguments/outline', 'Send outline alone, or a range (startLine, endLine, offset, length) without outline.'],
  ['read_document', { id, offset: -1 }, 0, 'arguments/offset', 'Send an offset of 0 or more characters.'],
  ['read_document', { id, offset: 1.5 }, 0, 'arguments/offset', 'Send an offset of 0 or more characters.'],
  ['read_document', { id, startLine: 0 }, 0, 'arguments/startLine', 'Send a line number from 1.'],
  ['read_document', { id, startLine: 1.5 }, 0, 'arguments/startLine', 'Send a line number from 1.'],
  ['read_document', { id, startLine: 1, endLine: 0 }, 0, 'arguments/endLine', 'Send an endLine that is not before startLine.'],
  ['read_document', { id, startLine: 5, endLine: 4 }, 0, 'arguments/endLine', 'Send an endLine that is not before startLine.'],
  ['read_document', { id, endLine: 0 }, 0, 'arguments/endLine', 'Send an endLine that is not before startLine.'],
  ['read_document', { id, endLine: 3 }, 0, 'arguments/startLine', 'Send startLine with endLine.'],
  ['read_document', { id, offset: 0, startLine: 1 }, 0, 'arguments/offset', 'Send either offset or startLine.'],
  ['read_document', { id, offset: 0, startLine: 1, length: 0 }, 0, 'arguments/offset', 'Send either offset or startLine.'],
  ['read_document', { id, length: 0 }, 0, 'arguments/length', 'Send a length from 1 to 100000.'],
  ['read_document', { id, length: 100_001 }, 0, 'arguments/length', 'Send a length from 1 to 100000.'],
  ['read_document', { id, offset: -1, startLine: 0 }, 0, 'arguments/offset', 'Send an offset of 0 or more characters.'],
  ['read_document', { id, bogus: 1, offset: -1 }, 0, 'arguments/bogus', 'This tool does not accept that argument.'],
  ['search_document', {}, 0, 'arguments/id', 'Send a document ID.'],
  ['search_document', { id }, 0, 'arguments/query', 'Send a query of 1 to 500 characters.'],
  ['search_document', { id, query: '' }, 0, 'arguments/query', 'Send a query of 1 to 500 characters.'],
  ['search_document', { id, query: 'a'.repeat(501) }, 0, 'arguments/query', 'Send a query of 1 to 500 characters.'],
  ['search_document', { id, query: 'a', regex: 'yes' }, 0, 'arguments/regex', 'Send true or false.'],
  ['search_document', { id, query: 'a', caseSensitive: 1 }, 0, 'arguments/caseSensitive', 'Send true or false.'],
  ['search_document', { id, query: 'a', limit: 101 }, 0, 'arguments/limit', 'Send a limit from 1 to 100.'],
  ['search_document', { id, query: 'a', limit: 0 }, 0, 'arguments/limit', 'Send a limit from 1 to 100.'],
  ['search_document', { id, query: '(', regex: true }, 0, 'arguments/query', 'Send a valid JavaScript regular expression.'],
  ['search_document', { id: 'bad id', query: '' }, 0, 'arguments/id', 'Send a document ID.'],
  ['read_guide', null, 0, 'name', 'read_guide takes an optional name.'],
  ['read_guide', { name: 5 }, 0, 'name', 'read_guide takes an optional name.'],
  ['read_guide', { other: 1 }, 0, 'name', 'read_guide takes an optional name.'],
];
for (const [tool, args, , path, message] of readCases) {
  it(`answers ${tool} ${JSON.stringify(args).slice(0, 60)} with the same message`, async () => {
    expect(await call(tool, args)).toMatchObject(bad(path, message));
  });
}

it('checks a continuation from another call before the limit', async () => {
  const foreign = 'a'.repeat(24) + '.1.0';
  expect(await call('board_outline', { cursor: foreign, limit: 0 })).toMatchObject(bad('arguments/cursor', 'Use a continuation for the same board and arguments.'));
  expect(await call('read_objects', { ids: ['a'], cursor: foreign })).toMatchObject(bad('arguments/cursor', 'Use a continuation for the same board and arguments.'));
});

it('accepts valid read arguments that sit exactly on a limit', async () => {
  expect((await call('search_board', { query: '😀'.repeat(200) })).status).toBe(200);
  expect((await call('search_board', { query: 'a'.repeat(200), limit: 50 })).status).toBe(200);
  expect((await call('board_outline', { limit: 200 })).status).toBe(200);
  expect((await call('board_outline', { within: undefined, cursor: undefined, limit: undefined })).status).toBe(200);
  expect((await call('read_objects', { ids: Array.from({ length: 50 }, (_, i) => 'o' + i) })).status).toBe(404);
  expect((await call('read_document', { id, length: 100_000 })).status).toBe(404);
  expect((await call('read_document', { id, outline: false, startLine: 1, endLine: 1 })).status).toBe(404);
  expect((await call('search_document', { id, query: 'a'.repeat(500), limit: 100 })).status).toBe(404);
});

it('does not reject a guide name longer than the published limit; it is simply not found', async () => {
  expect(await call('read_guide', { name: 'x'.repeat(70) })).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } });
});

const writeCases: [string, unknown, ReturnType<typeof bad> | ReturnType<typeof big>][] = [
  ['apply_changes', { basedOn: 0, commands: [] }, bad('arguments/commands', generic)],
  ['apply_changes', { basedOn: 0 }, bad('arguments/commands', generic)],
  ['apply_changes', {}, bad('arguments/basedOn', generic)],
  ['apply_changes', { basedOn: -1, commands: [{ type: 'delete' }] }, bad('arguments/basedOn', generic)],
  ['apply_changes', { basedOn: 0.5, commands: [{ type: 'delete' }] }, bad('arguments/basedOn', generic)],
  ['apply_changes', { basedOn: 0, commands: [{ type: 'nope' }] }, bad('arguments/commands/0/type', generic)],
  ['apply_changes', { basedOn: 0, commands: [{}] }, bad('arguments/commands/0/type', generic)],
  ['apply_changes', { basedOn: 0, commands: 'x' }, bad('arguments/commands', generic)],
  ['apply_changes', [], bad('arguments', generic)],
  ['apply_changes', { basedOn: 0, commands: [{ type: 'delete' }], taskId: 'bad id' }, bad('arguments/taskId', generic)],
  ['add_objects', { basedOn: 0, objects: [], bogus: 1 }, bad('arguments/bogus', generic)],
  ['add_objects', { basedOn: 'x', objects: [], bogus: 1 }, bad('arguments/basedOn', generic)],
  ['add_objects', { basedOn: 0, objects: [{ x: 0, y: 0 }] }, bad('arguments/objects/0/type', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0 }] }, bad('arguments/objects/0/y', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'bogus', x: 0, y: 0 }] }, bad('arguments/objects/0/type', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 1e9, y: 0 }] }, bad('arguments/objects/0/x', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, width: 63 }] }, bad('arguments/objects/0/width', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, rotation: 360 }] }, bad('arguments/objects/0/rotation', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, parent: 5 }] }, bad('arguments/objects/0/parent', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, shape: 'blob' }] }, bad('arguments/objects/0/shape', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, style: { textSize: 1 } }] }, bad('arguments/objects/0/style/textSize', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, style: { fill: 'nope' } }] }, bad('arguments/objects/0/style/fill', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, style: { extra: 1 } }] }, bad('arguments/objects/0/style/extra', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0, name: 'n'.repeat(121) }] }, big('Text exceeds the tool limit.', { limit: 120, path: 'arguments/objects/0/name' })],
  ['add_objects', { basedOn: 0, objects: Array.from({ length: 501 }, () => ({ type: 'note', x: 0, y: 0 })) }, big('Too many items in the call.', { limit: 500 })],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0 }], connectors: [{ from: 'a' }] }, bad('arguments/connectors/0/to', generic)],
  ['add_objects', { basedOn: 0, objects: [{ type: 'note', x: 0, y: 0 }], connectors: [{ from: 'a', to: 'b', arrow: 'both!' }] }, bad('arguments/connectors/0/arrow', generic)],
  ['create_diagram', { basedOn: 0, nodes: [] }, bad('arguments/nodes', generic)],
  ['create_diagram', { basedOn: 0, nodes: [{ type: 'note' }] }, bad('arguments/nodes/0/ref', generic)],
  ['create_diagram', { basedOn: 0, nodes: [{ ref: 'a' }], direction: 'up' }, bad('arguments/direction', generic)],
  ['create_diagram', { basedOn: 0, nodes: [{ ref: 'a' }], at: { x: 1 } }, bad('arguments/at/y', generic)],
  ['create_diagram', { basedOn: 0, nodes: [{ ref: 'a' }], section: 's'.repeat(200_001) }, big('Text exceeds the tool limit.', { limit: 200_000, path: 'arguments/section' })],
  ['update_objects', { basedOn: 0, objects: [{ text: 'x' }] }, bad('arguments/objects/0/id', generic)],
  ['update_objects', { basedOn: 0, objects: [], connectors: [{ id: 'c', stroke: 'nope' }] }, bad('arguments/connectors/0/stroke', generic)],
  ['update_objects', { basedOn: 0, objects: [], remove: [1] }, bad('arguments/remove/0', generic)],
  ['attach_asset', { basedOn: 0, text: 'x'.repeat(1_000_001) }, big('Text exceeds the tool limit.', { limit: 1_000_000, path: 'arguments/text' })],
  ['attach_asset', { basedOn: 0, path: 'p'.repeat(32_768) }, big('Text exceeds the tool limit.', { limit: 32_767, path: 'arguments/path' })],
  ['attach_asset', { basedOn: 0, name: 'n'.repeat(256) }, big('Text exceeds the tool limit.', { limit: 255, path: 'arguments/name' })],
  ['attach_asset', { basedOn: 0, as: 'a'.repeat(201) }, big('Text exceeds the tool limit.', { limit: 200, path: 'arguments/as' })],
  ['attach_asset', { basedOn: 0, objectId: 'bad id' }, bad('arguments/objectId', generic)],
  ['edit_document', { basedOn: 0, id }, bad('arguments/edits', generic)],
  ['edit_document', { basedOn: 0, id, edits: [] }, bad('arguments/edits', generic)],
  ['edit_document', { basedOn: 0, id, edits: [{ old: 'a' }] }, bad('arguments/edits/0/new', generic)],
  ['edit_document', { basedOn: 0, id, edits: [{ old: 'a', new: 1 }] }, bad('arguments/edits/0/new', generic)],
  ['edit_document', { basedOn: 0, id, edits: [{ old: 'a'.repeat(1_000_001), new: '' }] }, big('Text exceeds the tool limit.', { limit: 1_000_000, path: 'arguments/edits/0/old' })],
];
for (const [tool, args, expected] of writeCases) {
  it(`answers ${tool} ${JSON.stringify(args).slice(0, 70)} with the same error`, async () => {
    const result = await call(tool, args);
    expect(result).toMatchObject(expected);
  });
}

it('answers an unknown write tool', async () => {
  expect(await call('draw_cat', { basedOn: 0 })).toMatchObject({ status: 404, body: { error: { code: 'unknown_tool', message: 'There is no tool called "draw_cat".' } } });
});
