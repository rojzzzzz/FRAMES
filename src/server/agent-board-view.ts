import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CONTAINER_TYPES, HTML_TYPE, isAssetObjectType, isDocumentType, objectName, shapeKind, type Board, type BoardObject, type Connection } from '../domain/board.ts';
import { decodeHtml } from './html-preview.ts';
import type { ProjectStore } from './store.ts';

/** What an agent may read per call. `board_info` reports these; docs/agent-tools.md lists them. */
export const READ_LIMITS = { outlinePage: 200, searchPage: 50, readIds: 50, sourceChars: 100_000, readPageBytes: 2_000_000 };

/** A document's text by asset ID, or `undefined` when its file is missing. */
export type DocumentSources = (assetId: string) => Promise<string | undefined>;

/** Reads document sources from the project's asset files. HTML is decoded the way the board shows it. */
export function storeSources(store: Pick<ProjectStore, 'registeredAsset'>): DocumentSources {
  return async assetId => {
    const registered = store.registeredAsset(assetId);
    if (!registered) return undefined;
    const bytes = await readFile(registered.file).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    });
    if (!bytes) return undefined;
    return registered.mediaType === HTML_TYPE ? decodeHtml(bytes) : new TextDecoder().decode(bytes);
  };
}

/** The error object of docs/agent-tools.md. */
export type ToolError = { code: 'invalid_arguments' | 'not_found' | 'file_not_found' | 'stale_cursor' | 'too_large'; message: string; details?: Record<string, unknown> };
export type ViewResult<T> = T | { error: ToolError };
/** Paging options as the agent sent them; the view checks them. */
export type PageOptions = { cursor?: unknown; limit?: unknown };

export type OutlineEntry =
  | { id: string; type: string; title: string; parent: string | null; shape?: string }
  | { id: string; type: 'connector'; title: string; from: string; to: string };
/** An object as an agent reads it. A document carries its source, or `missingSource` when its file is gone. */
export type ObjectBody = Record<string, unknown> & { id: string };
/** Bodies that fit a budget, and outline entries for the objects after them. */
export type ContextPart = { items: unknown[]; omitted: OutlineEntry[]; truncated: boolean };

/** Cuts text to `limit` Unicode characters. */
export const capText = (text: string, limit: number) => text.length <= limit ? text : [...text.slice(0, limit * 2)].slice(0, limit).join('');

/** Everything an agent sees of `board`: one-line hint, outline entries, bodies, paged reads and search, within READ_LIMITS. */
export function agentBoardView(board: Board, sources: DocumentSources) {
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const connections = new Map(board.connections.map(item => [item.id, item]));
  const ordered = () => board.order.map(id => objects.get(id)!);
  const entry = (item: BoardObject) => objectEntry(board, item);
  const asset = (item: BoardObject) => {
    const id = item.content.assetId;
    return typeof id === 'string' && Object.hasOwn(board.assets, id) ? board.assets[id] : undefined;
  };

  async function body(object: BoardObject, options: { sourceChars?: number } = {}): Promise<ObjectBody> {
    const item = { ...object, title: objectName(board, object) };
    if (!isAssetObjectType(item.type)) return item;
    const file = asset(item);
    if (!file) return item;
    if (!isDocumentType(file.mediaType)) return { ...item, asset: file };
    const source = await sources(file.id);
    if (source === undefined) return { ...object, missingSource: true };
    const capped = capText(source, Math.min(options.sourceChars ?? READ_LIMITS.sourceChars, READ_LIMITS.sourceChars));
    return { ...item, asset: file, source: capped, ...(capped.length < source.length ? { truncated: true } : {}) };
  }

  const paging = new Paging(board);

  return {
    /** One line: revision, object count and up to four section names of up to 32 characters each. */
    hint() {
      const sections = board.objects.filter(object => object.type === 'section');
      const names = sections.slice(0, 4).map(section => capText(objectName(board, section), 32) || section.id.slice(0, 32));
      if (sections.length > names.length) names.push(`… +${sections.length - names.length} more`);
      return `rev ${board.revision} · ${board.objects.length} objects · ${sections.length} sections${names.length ? `: ${names.join(', ')}` : ''}`;
    },

    entry,
    body,

    /** Bodies in order while their JSON fits `chars`; everything after the first that does not fit becomes an outline entry. */
    async bodies(list: BoardObject[], options: { chars: number }): Promise<ContextPart> {
      const part: ContextPart = { items: [], omitted: [], truncated: false };
      let used = 2;
      for (const object of list) {
        if (!part.truncated) {
          const item = await body(object);
          const size = JSON.stringify(item).length + (part.items.length ? 1 : 0);
          if (used + size <= options.chars) { part.items.push(item); used += size; continue; }
          part.truncated = true;
        }
        part.omitted.push(entry(object));
      }
      return part;
    },

    /** Object and connector entries in board order, optionally only those inside a section or group. */
    outline(options: PageOptions & { within?: string }): ViewResult<{ revision: number; entries: OutlineEntry[]; next?: string }> {
      const scope = ['board_outline', options.within];
      const offset = paging.offset(scope, options.cursor);
      if (typeof offset !== 'number') return offset;
      const size = pageLimit(options.limit, READ_LIMITS.outlinePage);
      if (typeof size !== 'number') return size;
      let members: Set<string> | undefined;
      if (options.within !== undefined) {
        const container = objects.get(options.within);
        if (!container) return missingIds(board, [options.within]);
        if (!CONTAINER_TYPES.includes(container.type)) return invalidArgument('arguments/within', 'Send a section or group ID.');
        members = containerMembers(board, options.within);
      }
      const scopedObjects = members ? ordered().filter(item => members.has(item.id)) : ordered();
      const scopedConnections = members
        ? board.connections.filter(item => members.has(item.ends.source.objectId) && members.has(item.ends.target.objectId))
        : board.connections;
      const end = offset + size;
      const entries = [
        ...scopedObjects.slice(offset, end).map(entry),
        ...scopedConnections.slice(Math.max(0, offset - scopedObjects.length), Math.max(0, end - scopedObjects.length)).map(connectionEntry),
      ];
      return paging.page(scope, 'entries', entries, end < scopedObjects.length + scopedConnections.length ? end : undefined);
    },

    /** Current objects and connectors by ID, in the order asked, paged at READ_LIMITS.readPageBytes of JSON. */
    async read(ids: string[], options: { cursor?: unknown } = {}): Promise<ViewResult<{ revision: number; items: unknown[]; next?: string }>> {
      const scope = ['read_objects', ids];
      const offset = paging.offset(scope, options.cursor);
      if (typeof offset !== 'number') return offset;
      const unknown = [...new Set(ids.filter(id => !objects.has(id) && !connections.has(id)))];
      if (unknown.length) return missingIds(board, unknown);

      const items: unknown[] = [];
      // Leave space for the response envelope and cursor, including the maximum revision.
      let remaining = READ_LIMITS.readPageBytes - 128;
      for (let index = offset; index < ids.length; index += 1) {
        const id = ids[index];
        const object = objects.get(id);
        const item = object ? await body(object) : connections.get(id)!;
        if ('missingSource' in item) {
          const assetId = asset(item as BoardObject)!.id;
          return { error: { code: 'file_not_found', message: `The source file for ${JSON.stringify(id)} is missing.`, details: { id, assetId } } };
        }
        const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes > remaining) {
          if (items.length) return paging.page(scope, 'items', items, index);
          return { error: { code: 'too_large', message: `Board item ${JSON.stringify(id)} exceeds the read response limit.`, details: { limit: READ_LIMITS.readPageBytes, id } } };
        }
        remaining -= bytes;
        items.push(item);
      }
      return paging.page(scope, 'items', items);
    },

    /** Literal, case-insensitive matches in object text, document names and sources, and connector labels, with excerpts of up to 200 characters. */
    async search(query: string, options: PageOptions = {}): Promise<ViewResult<{ revision: number; entries: (OutlineEntry & { match: string })[]; next?: string }>> {
      const scope = ['search_board', query];
      const offset = paging.offset(scope, options.cursor);
      if (typeof offset !== 'number') return offset;
      const size = pageLimit(options.limit, READ_LIMITS.searchPage);
      if (typeof size !== 'number') return size;

      const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
      const objectMatch = async (object: BoardObject) => {
        const textMatch = matchExcerpt(object.content.text, pattern);
        if (textMatch !== undefined || object.type !== 'document') return textMatch;
        const file = asset(object);
        if (!file) return undefined;
        const nameMatch = matchExcerpt(file.name, pattern);
        if (nameMatch !== undefined) return nameMatch;
        const source = await sources(file.id);
        return source === undefined ? undefined : matchExcerpt(source, pattern);
      };
      const entries: (OutlineEntry & { match: string })[] = [];
      const candidates = [...ordered().map(object => ({ object })), ...board.connections.map(connection => ({ connection }))];
      for (let index = offset; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        const match = 'object' in candidate ? await objectMatch(candidate.object) : matchExcerpt(candidate.connection.label, pattern);
        if (match === undefined) continue;
        if (entries.length === size) return paging.page(scope, 'entries', entries, index);
        entries.push({ ...('object' in candidate ? entry(candidate.object) : connectionEntry(candidate.connection)), match });
      }
      return paging.page(scope, 'entries', entries);
    },
  };
}

export type AgentBoardView = ReturnType<typeof agentBoardView>;

const invalidArgument = (path: string, message: string) => ({ error: { code: 'invalid_arguments' as const, message, details: { path } } });
const firstLine = (value: string) => value.split(/[\r\n\u2028\u2029]/, 1)[0];

function objectEntry(board: Board, item: BoardObject): OutlineEntry {
  return {
    id: item.id, type: item.type, title: objectName(board, item), parent: item.parent ?? null,
    ...(item.type === 'shape' ? { shape: shapeKind(item) } : {}),
  };
}

function connectionEntry(item: Connection): OutlineEntry {
  return { id: item.id, type: 'connector', from: item.ends.source.objectId, to: item.ends.target.objectId, title: capText(firstLine(item.label), 120) };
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

function missingIds(board: Board, ids: string[]) {
  const removedAt = Object.fromEntries(ids.filter(id => Object.hasOwn(board.tombstones, id)).map(id => [id, board.tombstones[id]]));
  return { error: { code: 'not_found' as const, message: `The board has no item with ID ${ids.map(id => JSON.stringify(id)).join(', ')}.`, details: { ids, removedAt } } };
}

function pageLimit(limit: unknown, maximum: number) {
  if (limit === undefined) return maximum;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maximum) {
    return invalidArgument('arguments/limit', `Send a limit from 1 to ${maximum}.`);
  }
  return limit;
}

/** Continuations are bound to the board, the call's arguments and the revision they were read at. */
class Paging {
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

function matchExcerpt(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match) return undefined;
  const hitLength = [...match[0]].length;
  const beforeCount = Math.floor((200 - hitLength) / 2);
  const before = [...text.slice(Math.max(0, match.index - beforeCount * 2), match.index)];
  const prefix = before.slice(Math.max(0, before.length - beforeCount)).join('');
  return capText(prefix + text.slice(match.index, match.index + 400), 200);
}
