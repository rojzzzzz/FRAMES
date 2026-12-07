import { createHash } from 'node:crypto';
import { CONTAINER_TYPES, type Board, type BoardObject } from '../domain/board.ts';
import { idPattern as requestId, isRecord as record } from '../domain/validation.ts';
import type { AgentBoardView as View, ToolError, ViewResult } from './agent-board-view.ts';

export const READ_LIMITS = { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100_000, rangeChars: 20_000, searchMatches: 100, readPageBytes: 2_000_000 };

/** Tool argument checks and continuation validation share the wire contract here. */
const invalidArgument = (path: string, message: string) => ({ error: { code: 'invalid_arguments' as const, message, details: { path } } });
export const boardInfoProblem = (args: unknown) => !record(args) || Object.keys(args).length > 0
  ? invalidArgument('arguments', 'board_info takes an empty arguments object.') : undefined;
export const containerProblem = (object: BoardObject) => !CONTAINER_TYPES.includes(object.type)
  ? invalidArgument('arguments/within', 'Send a section or group ID.') : undefined;

function readArguments(args: unknown, keys: string[]): { error: ToolError } | undefined {
  if (!record(args)) return invalidArgument('arguments', 'Send an arguments object.');
  const unknown = Object.keys(args).find(key => !keys.includes(key));
  if (unknown !== undefined) return invalidArgument('arguments/' + unknown, 'This tool does not accept that argument.');
}

export function boardOutline(view: View, input: unknown): ViewResult<unknown> {
  const problem = readArguments(input, ['within', 'cursor', 'limit']);
  if (problem) return problem;
  const { within, cursor, limit } = input as Record<string, unknown>;
  if (within !== undefined && (typeof within !== 'string' || !requestId.test(within))) {
    return invalidArgument('arguments/within', 'Send a section or group ID.');
  }
  return view.outline({ within: within as string | undefined, cursor, limit });
}

export async function readObjects(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments(input, ['ids', 'cursor']);
  if (problem) return problem;
  const { ids, cursor } = input as Record<string, unknown>;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > READ_LIMITS.readIds || !ids.every(id => typeof id === 'string' && requestId.test(id))) {
    return invalidArgument('arguments/ids', `Send 1 to ${READ_LIMITS.readIds} object or connector IDs.`);
  }
  return view.read(ids, { cursor });
}

export async function searchBoard(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments(input, ['query', 'cursor', 'limit']);
  if (problem) return problem;
  const { query, cursor, limit } = input as Record<string, unknown>;
  if (typeof query !== 'string' || query.length < 1 || [...query.slice(0, 402)].length > 200) {
    return invalidArgument('arguments/query', 'Send a query of 1 to 200 characters.');
  }
  return view.search(query, { cursor, limit });
}

const integerFrom = (value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;

export async function readDocument(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments(input, ['id', 'offset', 'startLine', 'endLine', 'length', 'outline']);
  if (problem) return problem;
  const { id, offset, startLine, endLine, length, outline } = input as Record<string, unknown>;
  if (typeof id !== 'string' || !requestId.test(id)) return invalidArgument('arguments/id', 'Send a document ID.');
  if (outline !== undefined && typeof outline !== 'boolean') return invalidArgument('arguments/outline', 'Send true or false.');
  if (outline) {
    if ([offset, startLine, endLine, length].some(value => value !== undefined)) return invalidArgument('arguments/outline', 'Send outline alone, or a range (startLine, endLine, offset, length) without outline.');
    return view.outlineSource(id);
  }
  if (offset !== undefined && !integerFrom(offset, 0)) return invalidArgument('arguments/offset', 'Send an offset of 0 or more characters.');
  if (startLine !== undefined && !integerFrom(startLine, 1)) return invalidArgument('arguments/startLine', 'Send a line number from 1.');
  if (endLine !== undefined && !integerFrom(endLine, startLine === undefined ? 1 : Number(startLine))) {
    return invalidArgument('arguments/endLine', 'Send an endLine that is not before startLine.');
  }
  if (endLine !== undefined && startLine === undefined) return invalidArgument('arguments/startLine', 'Send startLine with endLine.');
  if (offset !== undefined && startLine !== undefined) return invalidArgument('arguments/offset', 'Send either offset or startLine.');
  if (length !== undefined && !integerFrom(length, 1, READ_LIMITS.sourceChars)) {
    return invalidArgument('arguments/length', `Send a length from 1 to ${READ_LIMITS.sourceChars}.`);
  }
  return view.readSource(id, { offset: offset as number | undefined, startLine: startLine as number | undefined, endLine: endLine as number | undefined, length: (length as number | undefined) ?? READ_LIMITS.rangeChars });
}

export async function searchDocument(view: View, input: unknown): Promise<ViewResult<unknown>> {
  const problem = readArguments(input, ['id', 'query', 'regex', 'caseSensitive', 'limit']);
  if (problem) return problem;
  const { id, query, regex, caseSensitive, limit } = input as Record<string, unknown>;
  if (typeof id !== 'string' || !requestId.test(id)) return invalidArgument('arguments/id', 'Send a document ID.');
  if (typeof query !== 'string' || query.length < 1 || query.length > 500) return invalidArgument('arguments/query', 'Send a query of 1 to 500 characters.');
  if (regex !== undefined && typeof regex !== 'boolean') return invalidArgument('arguments/regex', 'Send true or false.');
  if (caseSensitive !== undefined && typeof caseSensitive !== 'boolean') return invalidArgument('arguments/caseSensitive', 'Send true or false.');
  if (limit !== undefined && !integerFrom(limit, 1, READ_LIMITS.searchMatches)) return invalidArgument('arguments/limit', `Send a limit from 1 to ${READ_LIMITS.searchMatches}.`);
  let pattern: RegExp;
  try { pattern = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi'); }
  catch { return invalidArgument('arguments/query', 'Send a valid JavaScript regular expression.'); }
  return view.searchSource(id, { pattern, limit: (limit as number | undefined) ?? 20, regex: regex === true });
}

export function pageLimit(limit: unknown, maximum: number) {
  if (limit === undefined) return maximum;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maximum) {
    return invalidArgument('arguments/limit', `Send a limit from 1 to ${maximum}.`);
  }
  return limit;
}

/** Continuations are bound to the board, the call's arguments and the revision they were read at. */
export class Paging {
  constructor(private readonly board: Board) {}

  offset(scope: unknown[], cursor: unknown): number | { error: ToolError } {
    if (cursor === undefined) return 0;
    const parts = typeof cursor === 'string' && cursor.length <= 80 && /^([0-9a-f]{24})\.([0-9]{1,16})\.([0-9]{1,16})$/.exec(cursor);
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
