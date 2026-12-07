import { createHash } from 'node:crypto';
import { BoardError, type Board } from '../domain/board.ts';
import { agentName, nameFormatProblem, nameKey } from '../domain/participants.ts';
import { agentBoardView, READ_LIMITS, storeSources, type ToolError, type ViewResult } from './agent-board-view.ts';
import { boardOutline, readObjects, searchBoard, readDocument, searchDocument, boardInfoProblem } from './agent-read-arguments.ts';
import type { ProjectStore } from './store.ts';
import { idPattern as requestId, isRecord as record } from '../domain/validation.ts';
import { writeAgentTool, writeTools } from './agent-write.ts';
import { WriteError, writeLimit } from './agent-write-common.ts';
import { listGuides, readGuide } from './guides.ts';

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
}, {
  name: 'read_document',
  description: `Read part of a Markdown or HTML document's source: from startLine (to endLine) or from offset, up to length characters (default ${limits.rangeChars}). Returns totalChars and totalLines; follow nextOffset to continue. With outline: true (alone) it returns the document's map instead: headings, landmarks, ids, scripts and styles with their line ranges. Navigate large documents by outline, then search_document, then read a range.`,
  inputSchema: {
    type: 'object',
    properties: {
      id: idSchema, startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 },
      offset: { type: 'integer', minimum: 0 }, outline: { type: 'boolean' }, length: { type: 'integer', minimum: 1, maximum: limits.sourceChars },
    },
    required: ['id'], additionalProperties: false,
  },
}, {
  name: 'search_document',
  description: 'Find text in one document\'s source. Returns the match count and matches with line, column, offset and a short excerpt. Literal and case-insensitive unless regex or caseSensitive is set.',
  inputSchema: {
    type: 'object',
    properties: {
      id: idSchema, query: { type: 'string', minLength: 1, maxLength: 500 }, regex: { type: 'boolean' }, caseSensitive: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: limits.searchMatches },
    },
    required: ['id', 'query'], additionalProperties: false,
  },
}, {
  name: 'read_guide',
  description: 'Open a FRAMES guide for a kind of work, such as reading and editing large documents. Without a name, lists the guides with one line each.',
  inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 64 } }, additionalProperties: false },
}, ...Object.entries(writeTools).map(([name, definition]) => ({ name, ...definition }))];

/** The participant an agent name always maps to on this board, ignoring letter case. */
export const agentId = (boardId: string, name: string) => `agent-${createHash('sha256').update(`${boardId}\n${nameKey(name)}`).digest('hex').slice(0, 32)}`;

export function agentProfile(board: Board, participantId: string, name: string) {
  return { name: agentName(board.participants, participantId, name), kind: 'agent' as const };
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
  const view = agentBoardView(board, storeSources(store));
  if (call.tool === 'board_info') {
    const problem = boardInfoProblem(call.arguments);
    if (problem) return reply(problem);
    return success({ boardId: board.id, title: board.title, revision: board.revision, hint: view.hint(), you: { participantId, name: profile.name }, limits });
  }

  if (call.tool === 'board_outline') return reply(boardOutline(view, call.arguments));
  if (call.tool === 'read_objects') return reply(await readObjects(view, call.arguments));
  if (call.tool === 'search_board') return reply(await searchBoard(view, call.arguments));
  if (call.tool === 'read_document') return reply(await readDocument(view, call.arguments));
  if (call.tool === 'search_document') return reply(await searchDocument(view, call.arguments));

  if (call.tool === 'read_guide') return readGuideTool(call.arguments);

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

const success = (body: unknown): AgentReply => ({ status: 200, body });

const statuses: Record<ToolError['code'], number> = { invalid_arguments: 400, not_found: 404, file_not_found: 404, stale_cursor: 409, too_large: 413, search_timeout: 422 };
const reply = <T>(result: ViewResult<T>): AgentReply => {
  if (typeof result === 'object' && result !== null && 'error' in result) {
    const { code, message, details } = result.error;
    return failure(statuses[code], code, message, details);
  }
  return success(result);
};

async function readGuideTool(args: unknown): Promise<AgentReply> {
  const keys = record(args) ? Object.keys(args) : undefined;
  if (!record(args) || !keys || keys.some(key => key !== 'name') || (args.name !== undefined && typeof args.name !== 'string')) {
    return failure(400, 'invalid_arguments', 'read_guide takes an optional name.', { path: 'name' });
  }
  const guides = await listGuides();
  if (args.name === undefined) return success({ guides });
  const guide = await readGuide(args.name);
  if (!guide) return failure(404, 'not_found', `There is no guide named "${args.name}".`, { guides: guides.map(item => item.name) });
  return success({ name: guide.name, description: guide.description, content: guide.content });
}
