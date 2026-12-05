import { createHash } from 'node:crypto';
import { BoardError, nameFormatProblem, nameProblem, type Board } from '../domain/board.ts';
import { agentBoardView, READ_LIMITS, storeSources, type AgentBoardView as View, type ToolError, type ViewResult } from './agent-board-view.ts';
import type { ProjectStore } from './store.ts';
import { idPattern as requestId, isRecord as record } from '../domain/validation.ts';
import { writeAgentTool, writeTools } from './agent-write.ts';
import { WriteError, writeLimit } from './agent-write-common.ts';

/** A tool result or an error, as the agent endpoint sends it. See docs/agent-tools.md. */
export type AgentReply = { status: number; body: unknown };
const failure = (status: number, code: string, message: string, details?: Record<string, unknown>): AgentReply =>
  ({ status, body: { error: { code, message, ...(details ? { details } : {}) } } });
const limits = { ...READ_LIMITS, writeItems: writeLimit };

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
    return success({ boardId: board.id, title: board.title, revision: board.revision, hint: agentBoardView(board, storeSources(store)).hint(), you: { participantId, name: profile.name }, limits });
  }

  const view = agentBoardView(board, storeSources(store));
  if (call.tool === 'board_outline') return boardOutline(view, call.arguments);
  if (call.tool === 'read_objects') return readObjects(view, call.arguments);
  if (call.tool === 'search_board') return searchBoard(view, call.arguments);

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

const statuses: Record<ToolError['code'], number> = { invalid_arguments: 400, not_found: 404, file_not_found: 404, stale_cursor: 409, too_large: 413 };
const reply = <T>(result: ViewResult<T>): AgentReply => {
  if (typeof result === 'object' && result !== null && 'error' in result) {
    const { code, message, details } = result.error;
    return failure(statuses[code], code, message, details);
  }
  return success(result);
};

function readArguments(args: unknown, keys: string[]): AgentReply | undefined {
  if (!record(args)) return invalidArgument('arguments', 'Send an arguments object.');
  const unknown = Object.keys(args).find(key => !keys.includes(key));
  if (unknown !== undefined) return invalidArgument('arguments/' + unknown, 'This tool does not accept that argument.');
}

function boardOutline(view: View, input: unknown): AgentReply {
  const problem = readArguments(input, ['within', 'cursor', 'limit']);
  if (problem) return problem;
  const { within, cursor, limit } = input as Record<string, unknown>;
  if (within !== undefined && (typeof within !== 'string' || !requestId.test(within))) {
    return invalidArgument('arguments/within', 'Send a section or group ID.');
  }
  return reply(view.outline({ within: within as string | undefined, cursor, limit }));
}

async function readObjects(view: View, input: unknown): Promise<AgentReply> {
  const problem = readArguments(input, ['ids', 'cursor']);
  if (problem) return problem;
  const { ids, cursor } = input as Record<string, unknown>;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > limits.readIds || !ids.every(id => typeof id === 'string' && requestId.test(id))) {
    return invalidArgument('arguments/ids', `Send 1 to ${limits.readIds} object or connector IDs.`);
  }
  return reply(await view.read(ids, { cursor }));
}

async function searchBoard(view: View, input: unknown): Promise<AgentReply> {
  const problem = readArguments(input, ['query', 'cursor', 'limit']);
  if (problem) return problem;
  const { query, cursor, limit } = input as Record<string, unknown>;
  if (typeof query !== 'string' || query.length < 1 || [...query.slice(0, 402)].length > 200) {
    return invalidArgument('arguments/query', 'Send a query of 1 to 200 characters.');
  }
  return reply(await view.search(query, { cursor, limit }));
}
