import { createHash } from 'node:crypto';
import { CONTAINER_TYPES, type Board, type BoardObject } from '../domain/board.ts';
import { isRecord as record } from '../domain/validation.ts';
import { array, boolean, findProblem, id, integer, object, say, string, type Schema } from './agent-schema.ts';
import type { AgentBoardView as View, ToolError, ViewResult } from './agent-board-view.ts';

export const READ_LIMITS = { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100_000, rangeChars: 20_000, searchMatches: 100, readPageBytes: 2_000_000 };

/** Tool argument checks and continuation validation share the wire contract here. */
const invalidArgument = (path: string, message: string) => ({ error: { code: 'invalid_arguments' as const, message, details: { path } } });
export const containerProblem = (object: BoardObject) => !CONTAINER_TYPES.includes(object.type)
  ? invalidArgument('arguments/within', 'Send a section or group ID.') : undefined;

const documentId = say('Send a document ID.', id);
/** The shape of a continuation: board and arguments, revision, offset. */
const CURSOR_FORMAT = /^([0-9a-f]{24})\.([0-9]{1,16})\.([0-9]{1,16})$/;
const cursor = say('Use the continuation returned by this tool.', string(80, { checkPattern: CURSOR_FORMAT.source }));
const limitOf = (maximum: number) => say(`Send a limit from 1 to ${maximum}.`, integer(1, maximum));
const pageProperties = (maximum: number) => ({ cursor, limit: limitOf(maximum) });
const trueOrFalse = say('Send true or false.', boolean);
const unknownSay = 'This tool does not accept that argument.';
const readObject = (properties: Record<string, Schema>, required?: string[]): Schema => ({ ...object(properties, required), unknownSay });

/** What each read tool takes, with what to tell an agent that gets an argument wrong. */
export const readTools = {
  view_object: {
    description: 'See part of the board as a picture (at most 1024 pixels per side). An image or Markdown/HTML card shows as an upright thumbnail; a section or group shows with what it holds; any other object or a connector shows with everything its connectors join, as the canvas draws it in the light theme; a message ID shows the area circled for it, with its loop. Returns pixels and a transform from picture fractions to board coordinates, including crop, scale, parent placement and rotation. Use this to locate things in pictures and to check how a diagram looks; no annotation is created.',
    inputSchema: readObject({ id: say('Send an object or connector ID.', id) }, ['id']),
  },
  board_info: {
    description: 'Get the board identity, revision, compact summary and tool limits.',
    inputSchema: say('board_info takes an empty arguments object.', object({})),
  },
  board_outline: {
    description: 'List object titles, section membership and connectors in board order.',
    inputSchema: readObject({ within: say('Send a section or group ID.', id), ...pageProperties(READ_LIMITS.outlinePage) }),
  },
  read_objects: {
    description: 'Read current objects and connectors by ID. Repeat the same IDs with the returned cursor when a response is paged.',
    inputSchema: readObject({
      ids: say(`Send 1 to ${READ_LIMITS.readIds} object or connector IDs.`, array(id, 1, READ_LIMITS.readIds)), cursor,
    }, ['ids']),
  },
  search_board: {
    description: 'Find literal text in objects, connectors and document source, with paged excerpts.',
    inputSchema: readObject({
      query: say('Send a query of 1 to 200 characters.', string(200, { minLength: 1, codePoints: true })), ...pageProperties(READ_LIMITS.searchPage),
    }, ['query']),
  },
  read_document: {
    description: `Read part of a Markdown or HTML document's source: from startLine (to endLine) or from offset, up to length characters (default ${READ_LIMITS.rangeChars}). Returns totalChars and totalLines; follow nextOffset to continue. With outline: true (alone) it returns the document's map instead: headings, landmarks, ids, scripts and styles with their line ranges. Navigate large documents by outline, then search_document, then read a range.`,
    inputSchema: readObject({
      id: documentId, startLine: say('Send a line number from 1.', integer(1)), endLine: say('Send an endLine that is not before startLine.', integer(1)),
      offset: say('Send an offset of 0 or more characters.', integer(0)), outline: trueOrFalse,
      length: say(`Send a length from 1 to ${READ_LIMITS.sourceChars}.`, integer(1, READ_LIMITS.sourceChars)),
    }, ['id']),
  },
  search_document: {
    description: 'Find text in one document\'s source. Returns the match count and matches with line, column, offset and a short excerpt. Literal and case-insensitive unless regex or caseSensitive is set.',
    inputSchema: readObject({
      id: documentId, query: say('Send a query of 1 to 500 characters.', string(500, { minLength: 1 })), regex: trueOrFalse, caseSensitive: trueOrFalse,
      limit: limitOf(READ_LIMITS.searchMatches),
    }, ['id', 'query']),
  },
  read_guide: {
    description: 'Open a FRAMES guide for a kind of work, such as reading and editing large documents. Without a name, lists the guides with one line each.',
    // An unknown or overlong name is a missing guide, not a bad argument.
    inputSchema: say('read_guide takes an optional name.', object({ name: { ...string(64), advisoryLength: true } })),
  },
};

const problemIn = (tool: keyof typeof readTools, args: unknown, path: string, only?: string[]) =>
  findProblem(readTools[tool].inputSchema, args, path, { order: 'declared', only });
/** The error for the first thing wrong with `args` for `tool`, checking only the listed arguments if given. */
export function readArguments(tool: keyof typeof readTools, args: unknown, only?: string[]): { error: ToolError } | undefined {
  if (!record(args)) return invalidArgument('arguments', 'Send an arguments object.');
  const problem = problemIn(tool, args, 'arguments', only);
  return problem && invalidArgument(problem.path, problem.say ?? unknownSay);
}

export const boardInfoProblem = (args: unknown) => {
  const problem = problemIn('board_info', args, 'arguments');
  return problem && invalidArgument(problem.path, problem.say!);
};
/** What is wrong with the arguments of `read_guide`, reported at `name` like the tool has always done. */
export const readGuideProblem = (args: unknown) => problemIn('read_guide', args, 'name');

export function boardOutline(view: View, input: unknown): ViewResult<unknown> {
  // The view checks the limit after the continuation's board, arguments and revision, so that order is kept.
  const problem = readArguments('board_outline', input, ['within', 'cursor']);
  if (problem) return problem;
  const { within, cursor, limit } = input as Record<string, unknown>;
  return view.outline({ within: within as string | undefined, cursor, limit });
}

export async function readObjects(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments('read_objects', input, ['ids', 'cursor']);
  if (problem) return problem;
  const { ids, cursor } = input as Record<string, unknown>;
  return view.read(ids as string[], { cursor });
}

export async function searchBoard(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments('search_board', input, ['query', 'cursor']);
  if (problem) return problem;
  const { query, cursor, limit } = input as Record<string, unknown>;
  return view.search(query as string, { cursor, limit });
}

export async function readDocument(view: View, input: unknown): Promise<ViewResult<unknown>> {
  // Each rule that compares two arguments sits where it always has among the single-argument checks, so the first problem reported stays the same.
  const problem = readArguments('read_document', input, ['id', 'outline']);
  if (problem) return problem;
  const { id, offset, startLine, endLine, length, outline } = input as Record<string, unknown>;
  if (outline) {
    if ([offset, startLine, endLine, length].some(value => value !== undefined)) return invalidArgument('arguments/outline', 'Send outline alone, or a range (startLine, endLine, offset, length) without outline.');
    return view.outlineSource(id as string);
  }
  const rangeProblem = readArguments('read_document', input, ['offset', 'startLine', 'endLine']);
  if (rangeProblem) return rangeProblem;
  if (endLine !== undefined && startLine !== undefined && (endLine as number) < (startLine as number)) {
    return invalidArgument('arguments/endLine', 'Send an endLine that is not before startLine.');
  }
  if (endLine !== undefined && startLine === undefined) return invalidArgument('arguments/startLine', 'Send startLine with endLine.');
  if (offset !== undefined && startLine !== undefined) return invalidArgument('arguments/offset', 'Send either offset or startLine.');
  const lengthProblem = readArguments('read_document', input, ['length']);
  if (lengthProblem) return lengthProblem;
  return view.readSource(id as string, { offset: offset as number | undefined, startLine: startLine as number | undefined, endLine: endLine as number | undefined, length: (length as number | undefined) ?? READ_LIMITS.rangeChars });
}

export async function searchDocument(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments('search_document', input);
  if (problem) return problem;
  const { id, query, regex, caseSensitive, limit } = input as Record<string, unknown>;
  let pattern: RegExp;
  try { pattern = new RegExp(regex ? query as string : (query as string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi'); }
  catch { return invalidArgument('arguments/query', 'Send a valid JavaScript regular expression.'); }
  return view.searchSource(id as string, { pattern, limit: (limit as number | undefined) ?? 20, regex: regex === true });
}

export function pageLimit(limit: unknown, maximum: number) {
  if (limit === undefined) return maximum;
  const problem = findProblem(limitOf(maximum), limit, 'arguments/limit', { order: 'declared' });
  return problem ? invalidArgument(problem.path, problem.say!) : limit as number;
}

/** Continuations are bound to the board, the call's arguments and the revision they were read at. */
export class Paging {
  constructor(private readonly board: Board) {}

  offset(scope: unknown[], cursor: unknown): number | { error: ToolError } {
    if (cursor === undefined) return 0;
    const parts = typeof cursor === 'string' && cursor.length <= 80 && CURSOR_FORMAT.exec(cursor);
    if (!parts || !Number.isSafeInteger(Number(parts[3]))) return invalidArgument('arguments/cursor', 'Use the continuation returned by this tool.');
    if (parts[1] !== this.scope(scope)) return invalidArgument('arguments/cursor', 'Use a continuation for the same board and arguments.');
    if (Number(parts[2]) !== this.board.revision) return { error: { code: 'stale_cursor', message: 'The board changed. Start the read again without a cursor.' } };
    return Number(parts[3]);
  }

  page<K extends 'entries' | 'items', T>(scope: unknown[], key: K, entries: T[], next?: number) {
    return {
      revision: this.board.revision, [key]: entries,
      ...(next === undefined ? {} : { next: `${this.scope(scope)}.${this.board.revision}.${next}` }),
    } as { revision: number; next?: string } & Record<K, T[]>;
  }

  private scope(scope: unknown[]) {
    return createHash('sha256').update(JSON.stringify([this.board.id, ...scope])).digest('hex').slice(0, 24);
  }
}
