import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { BoardError, CONTAINER_TYPES, HTML_TYPE, isAssetObjectType, isDocumentType, nameFormatProblem, nameProblem, objectName, shapeKind, type Board, type BoardObject, type Connection } from '../domain/board.ts';
import { decodeHtml } from './html-preview.ts';
import type { ProjectStore } from './store.ts';
import { idPattern as requestId, isRecord as record } from '../domain/validation.ts';
import { writeAgentTool, writeTools } from './agent-write.ts';
import { WriteError, writeLimit } from './agent-write-common.ts';

/** A tool result or an error, as the agent endpoint sends it. See docs/agent-tools.md. */
export type AgentReply = { status: number; body: unknown };
const failure = (status: number, code: string, message: string, details?: Record<string, unknown>): AgentReply =>
  ({ status, body: { error: { code, message, ...(details ? { details } : {}) } } });
const limits = { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100_000, readPageBytes: 2_000_000, writeItems: writeLimit };

const idSchema = { type: 'string', pattern: requestId.source };
const cursorSchema = { type: 'string', maxLength: 80 };
const pageSchema = (maximum: number) => ({ cursor: cursorSchema, limit: { type: 'integer', minimum: 1, maximum } });

/** Tool definitions for `GET /api/agent/tools`, in the shape MCP lists them. */
export const AGENT_TOOLS = [{
  name: 'board_info',
  description: 'Get the board identity, revision, compact summary and tool limits.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}, {
  name: 'board_outline',
  description: 'List object titles, section membership and connectors in board order.',
  inputSchema: { type: 'object', properties: { within: idSchema, ...pageSchema(limits.outlinePage) }, additionalProperties: false },
}, {
  name: 'read_objects',
  description: 'Read current objects and connectors by ID. Repeat the same IDs with the returned cursor when a response is paged.',
  inputSchema: {
    type: 'object',
    properties: { ids: { type: 'array', minItems: 1, maxItems: limits.readIds, items: idSchema }, cursor: cursorSchema },
    required: ['ids'], additionalProperties: false,
  },
}, {
  name: 'search_board',
  description: 'Find literal text in objects, connectors and document source, with paged excerpts.',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', minLength: 1, maxLength: 200 }, ...pageSchema(limits.searchPage) },
    required: ['query'], additionalProperties: false,
  },
}, ...Object.entries(writeTools).map(([name, definition]) => ({ name, ...definition }))];

/** The participant an agent name always maps to on this board, ignoring letter case. */
export const agentId = (boardId: string, name: string) => `agent-${createHash('sha256').update(`${boardId}\n${name.normalize('NFC').toLocaleLowerCase()}`).digest('hex').slice(0, 32)}`;

export function agentProfile(board: Board, participantId: string, name: string) {
  const known = board.participants[participantId];
  const collision = nameProblem(board, participantId, name);
  return { name: known?.name ?? (collision ? name.slice(0, 32) + ' (agent)' : name), kind: 'agent' as const };
}

/**
 * Who the agent named `name` is on this board. An agent whose name a person already uses joins under a marked one;
 * a name no one may have is a problem unless the agent already joined with it.
 */
export function agentIdentity(board: Board, name: string):
  { participantId: string; profile: ReturnType<typeof agentProfile>; problem?: undefined } | { problem: string } {
  const participantId = agentId(board.id, name);
  const problem = board.participants[participantId] ? undefined : nameFormatProblem(name);
  return problem ? { problem } : { participantId, profile: agentProfile(board, participantId, name) };
}

/** Runs one tool call from the agent named `name`. */
export async function callAgentTool(store: ProjectStore, name: string, call: unknown): Promise<AgentReply> {
  const board = store.read();
  const identity = agentIdentity(board, name);
  if (identity.problem !== undefined) return failure(400, 'invalid_arguments', `X-Frames-Agent: ${identity.problem}`, { path: 'X-Frames-Agent' });
  const { participantId, profile } = identity;

  if (!record(call) || typeof call.requestId !== 'string' || !requestId.test(call.requestId)) return failure(400, 'invalid_arguments', 'Send a requestId of letters, digits, and _ . : - (up to 128).', { path: 'requestId' });
  if (call.tool === 'board_info') {
    if (!record(call.arguments) || Object.keys(call.arguments).length > 0) return invalidArgument('arguments', 'board_info takes an empty arguments object.');
    return boardInfo(board, { participantId, name: profile.name });
  }

  if (call.tool === 'board_outline') return boardOutline(board, call.arguments);
  if (call.tool === 'read_objects') return readObjects(store, board, call.arguments);
  if (call.tool === 'search_board') return searchBoard(store, board, call.arguments);

  try {
    const result = await writeAgentTool(store, participantId, current => agentProfile(current, participantId, name),
      call.requestId, call.tool, call.arguments, call.taskId);
    if (result.outcome === 'conflicted') return failure(409, 'stale', 'The board has newer changes. Read it again before retrying.', result);
    return success(result);
  } catch (error) {
    if (error instanceof WriteError) return failure(error.status, error.code, error.message, error.details);
    if (!(error instanceof BoardError)) throw error;
    if (error.status === 409) {
      return failure(409, 'stale', error.message, { revision: store.read().revision, conflicts: error.id ? [{ id: error.id }] : [] });
    }
    return failure(422, 'invalid_change', error.message, error.id ? { id: error.id } : undefined);
  }
}

/** `path` names the argument within the call, as in `arguments/limit`. */
const invalidArgument = (path: string, message: string) => failure(400, 'invalid_arguments', message, { path });
const success = (body: unknown): AgentReply => ({ status: 200, body });

/** One line about the board: revision, object count and up to four section names of up to 32 characters each. */
export function boardHint(board: Board) {
  const sections = board.objects.filter(object => object.type === 'section');
  const names = sections.slice(0, 4).map(section => capText(objectName(board, section), 32) || section.id.slice(0, 32));
  if (sections.length > names.length) names.push(`… +${sections.length - names.length} more`);
  return `rev ${board.revision} · ${board.objects.length} objects · ${sections.length} sections${names.length ? `: ${names.join(', ')}` : ''}`;
}

function boardInfo(board: Board, you: { participantId: string; name: string }) {
  return success({ boardId: board.id, title: board.title, revision: board.revision, hint: boardHint(board), you, limits });
}

export const capText = (text: string, limit: number) => text.length <= limit ? text : [...text.slice(0, limit * 2)].slice(0, limit).join('');
const firstLine = (value: string) => value.split(/[\r\n\u2028\u2029]/, 1)[0];


type OutlineEntry =
  | { id: string; type: string; title: string; parent: string | null; shape?: string }
  | { id: string; type: 'connector'; title: string; from: string; to: string };

export function objectEntry(board: Board, item: BoardObject): OutlineEntry {
  return {
    id: item.id, type: item.type, title: objectName(board, item), parent: item.parent ?? null,
    ...(item.type === 'shape' ? { shape: shapeKind(item) } : {}),
  };
}

function connectionEntry(item: Connection): OutlineEntry {
  return { id: item.id, type: 'connector', from: item.ends.source.objectId, to: item.ends.target.objectId, title: capText(firstLine(item.label), 120) };
}

function orderedObjects(board: Board) {
  const objects = new Map(board.objects.map(item => [item.id, item]));
  return board.order.map(id => objects.get(id)!);
}

function containerMembers(board: Board, within: string) {
  const children = new Map<string, string[]>();
  for (const object of board.objects) {
    if (!object.parent) continue;
    const siblings = children.get(object.parent) ?? [];
    siblings.push(object.id);
    children.set(object.parent, siblings);
  }
  const members = new Set<string>();
  const pending = [within];
  while (pending.length) {
    for (const id of children.get(pending.pop()!) ?? []) {
      members.add(id);
      pending.push(id);
    }
  }
  return members;
}

function readArguments(args: unknown, keys: string[]): AgentReply | undefined {
  if (!record(args)) return invalidArgument('arguments', 'Send an arguments object.');
  const unknown = Object.keys(args).find(key => !keys.includes(key));
  if (unknown !== undefined) return invalidArgument('arguments/' + unknown, 'This tool does not accept that argument.');
}

function pageOffset(board: Board, scope: unknown[], cursor: unknown): number | AgentReply {
  if (cursor === undefined) return 0;
  const prefix = cursorScope(board, scope);
  const parts = typeof cursor === 'string' && cursor.length <= 80 && /^([0-9a-f]{24})\.([0-9]{1,16})\.([0-9]{1,16})$/.exec(cursor);
  if (!parts || !Number.isSafeInteger(Number(parts[3]))) return invalidArgument('arguments/cursor', 'Use the continuation returned by this tool.');
  if (parts[1] !== prefix) return invalidArgument('arguments/cursor', 'Use a continuation for the same board and arguments.');
  if (Number(parts[2]) !== board.revision) return failure(409, 'stale_cursor', 'The board changed. Start the read again without a cursor.');
  return Number(parts[3]);
}

function cursorScope(board: Board, scope: unknown[]) {
  return createHash('sha256').update(JSON.stringify([board.id, ...scope])).digest('hex').slice(0, 24);
}

function pageResult(board: Board, scope: unknown[], key: 'entries' | 'items', entries: unknown[], next?: number) {
  return success({
    revision: board.revision, [key]: entries,
    ...(next === undefined ? {} : { next: `${cursorScope(board, scope)}.${board.revision}.${next}` }),
  });
}

function pageLimit(limit: unknown, maximum: number): number | AgentReply {
  if (limit === undefined) return maximum;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maximum) {
    return invalidArgument('arguments/limit', `Send a limit from 1 to ${maximum}.`);
  }
  return limit;
}

function missingIds(board: Board, ids: string[]) {
  const removedAt = Object.fromEntries(ids.filter(id => Object.hasOwn(board.tombstones, id)).map(id => [id, board.tombstones[id]]));
  return failure(404, 'not_found', `The board has no item with ID ${ids.map(id => JSON.stringify(id)).join(', ')}.`, { ids, removedAt });
}

function boardOutline(board: Board, input: unknown): AgentReply {
  const problem = readArguments(input, ['within', 'cursor', 'limit']);
  if (problem) return problem;
  const { within, cursor, limit } = input as Record<string, unknown>;
  if (within !== undefined && (typeof within !== 'string' || !requestId.test(within))) {
    return invalidArgument('arguments/within', 'Send a section or group ID.');
  }
  const scope = ['board_outline', within];
  const offset = pageOffset(board, scope, cursor);
  if (typeof offset !== 'number') return offset;
  const size = pageLimit(limit, limits.outlinePage);
  if (typeof size !== 'number') return size;
  const objects = orderedObjects(board);
  let members: Set<string> | undefined;
  if (within !== undefined) {
    const container = objects.find(item => item.id === within);
    if (!container) return missingIds(board, [within]);
    if (!CONTAINER_TYPES.includes(container.type)) return invalidArgument('arguments/within', 'Send a section or group ID.');
    members = containerMembers(board, within);
  }
  const scopedObjects = members ? objects.filter(item => members.has(item.id)) : objects;
  const scopedConnections = members
    ? board.connections.filter(item => members.has(item.ends.source.objectId) && members.has(item.ends.target.objectId))
    : board.connections;
  const end = offset + size;
  const entries = [
    ...scopedObjects.slice(offset, end).map(item => objectEntry(board, item)),
    ...scopedConnections.slice(Math.max(0, offset - scopedObjects.length), Math.max(0, end - scopedObjects.length)).map(connectionEntry),
  ];
  return pageResult(board, scope, 'entries', entries, end < scopedObjects.length + scopedConnections.length ? end : undefined);
}

function objectAsset(board: Board, item: BoardObject) {
  const id = item.content.assetId;
  return typeof id === 'string' && Object.hasOwn(board.assets, id) ? board.assets[id] : undefined;
}

async function documentSource(store: ProjectStore, assetId: string) {
  const registered = store.registeredAsset(assetId);
  if (!registered) return undefined;
  const bytes = await readFile(registered.file).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!bytes) return undefined;
  return registered.mediaType === HTML_TYPE ? decodeHtml(bytes) : new TextDecoder().decode(bytes);
}

async function readObjects(store: ProjectStore, board: Board, input: unknown): Promise<AgentReply> {
  const problem = readArguments(input, ['ids', 'cursor']);
  if (problem) return problem;
  const { ids, cursor } = input as Record<string, unknown>;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > limits.readIds || !ids.every(id => typeof id === 'string' && requestId.test(id))) {
    return invalidArgument('arguments/ids', `Send 1 to ${limits.readIds} object or connector IDs.`);
  }
  const scope = ['read_objects', ids];
  const offset = pageOffset(board, scope, cursor);
  if (typeof offset !== 'number') return offset;
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const connections = new Map(board.connections.map(item => [item.id, item]));
  const unknown = [...new Set(ids.filter(id => !objects.has(id) && !connections.has(id)))];
  if (unknown.length) return missingIds(board, unknown);

  const items: unknown[] = [];
  // Leave space for the response envelope and cursor, including the maximum revision.
  let remaining = limits.readPageBytes - 128;
  for (let index = offset; index < ids.length; index += 1) {
    const id = ids[index];
    const object = objects.get(id);
    const result = object ? await readObject(store, board, object) : { item: connections.get(id)! };
    if ('error' in result) return result.error;
    const { item } = result;
    const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > remaining) {
      if (items.length) return pageResult(board, scope, 'items', items, index);
      return failure(413, 'too_large', `Board item ${JSON.stringify(id)} exceeds the read response limit.`, { limit: limits.readPageBytes, id });
    }
    remaining -= bytes;
    items.push(item);
  }
  return pageResult(board, scope, 'items', items);
}

export async function readObject(store: ProjectStore, board: Board, item: BoardObject): Promise<{ item: BoardObject } | { error: AgentReply }> {
  item = { ...item, title: objectName(board, item) };
  if (!isAssetObjectType(item.type)) return { item };
  const asset = objectAsset(board, item);
  if (!asset) return { item };
  if (!isDocumentType(asset.mediaType)) return { item: { ...item, asset } };
  const source = await documentSource(store, asset.id);
  if (source === undefined) {
    return { error: failure(404, 'file_not_found', `The source file for ${JSON.stringify(item.id)} is missing.`, { id: item.id, assetId: asset.id }) };
  }
  const capped = capText(source, limits.sourceChars);
  return { item: { ...item, asset, source: capped, ...(capped.length < source.length ? { truncated: true } : {}) } };
}

function matchExcerpt(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match) return undefined;
  const hitLength = [...match[0]].length;
  const beforeCount = Math.floor((200 - hitLength) / 2);
  const before = [...text.slice(Math.max(0, match.index - beforeCount * 2), match.index)];
  const prefix = before.slice(Math.max(0, before.length - beforeCount)).join('');
  return capText(prefix + text.slice(match.index, match.index + 400), 200);
}

async function objectMatch(store: ProjectStore, board: Board, object: BoardObject, pattern: RegExp) {
  const textMatch = matchExcerpt(object.content.text, pattern);
  if (textMatch !== undefined || object.type !== 'document') return textMatch;
  const asset = objectAsset(board, object);
  if (!asset) return undefined;
  const nameMatch = matchExcerpt(asset.name, pattern);
  if (nameMatch !== undefined) return nameMatch;
  const source = await documentSource(store, asset.id);
  return source === undefined ? undefined : matchExcerpt(source, pattern);
}

async function searchBoard(store: ProjectStore, board: Board, input: unknown): Promise<AgentReply> {
  const problem = readArguments(input, ['query', 'cursor', 'limit']);
  if (problem) return problem;
  const { query, cursor, limit } = input as Record<string, unknown>;
  if (typeof query !== 'string' || query.length < 1 || [...query.slice(0, 402)].length > 200) {
    return invalidArgument('arguments/query', 'Send a query of 1 to 200 characters.');
  }
  const scope = ['search_board', query];
  const offset = pageOffset(board, scope, cursor);
  if (typeof offset !== 'number') return offset;
  const size = pageLimit(limit, limits.searchPage);
  if (typeof size !== 'number') return size;

  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  const entries: (OutlineEntry & { match: string })[] = [];
  const candidates = [
    ...orderedObjects(board).map(object => ({ object })),
    ...board.connections.map(connection => ({ connection })),
  ];
  for (let index = offset; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const match = 'object' in candidate
      ? await objectMatch(store, board, candidate.object, pattern)
      : matchExcerpt(candidate.connection.label, pattern);
    if (match === undefined) continue;
    if (entries.length === size) return pageResult(board, scope, 'entries', entries, index);
    const entry = 'object' in candidate ? objectEntry(board, candidate.object) : connectionEntry(candidate.connection);
    entries.push({ ...entry, match });
  }
  return pageResult(board, scope, 'entries', entries);
}
