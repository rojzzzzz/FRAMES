import { readFile } from 'node:fs/promises';
import { READ_LIMITS, Paging, pageLimit, containerProblem } from './agent-read-arguments.ts';
import type { SharedView } from '../domain/shared-state.ts';
import { HTML_TYPE, isAssetObjectType, isDocumentType, objectName, shapeKind, type Board, type BoardObject, type Connection } from '../domain/board.ts';
import { linkHost, linkKind } from '../domain/link.ts';
import { decodeHtml } from './html-preview.ts';
import * as text from './document-source.ts';
import { outline } from './document-outline.ts';
import type { ProjectStore } from './store.ts';

/** What an agent may read per call. `board_info` reports these; docs/agent-tools.md lists them. */
export { READ_LIMITS } from './agent-read-arguments.ts';

/** What `read_objects` returns of a card's shared store, as JSON characters; the rest is counted in `omitted`. */
export const SHARED_READ_CHARS = 20_000;

/** The shared store of an HTML card, by its object and incarnation. A card with no store reads as revision 0. */
export type SharedStores = (card: { objectId: string; incarnation: number }) => Promise<SharedView>;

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
export type ToolError = { code: 'invalid_arguments' | 'not_found' | 'file_not_found' | 'stale_cursor' | 'too_large' | 'search_timeout'; message: string; details?: Record<string, unknown> };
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
export function agentBoardView(board: Board, sources: DocumentSources, stores?: SharedStores) {
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const connections = new Map(board.connections.map(item => [item.id, item]));
  const ordered = () => board.order.map(id => objects.get(id)!);
  const entry = (item: BoardObject) => objectEntry(board, item);
  const asset = (item: BoardObject) => {
    const id = item.content.assetId;
    return typeof id === 'string' && Object.hasOwn(board.assets, id) ? board.assets[id] : undefined;
  };

  async function body(object: BoardObject, options: { sourceChars?: number; sharedChars?: number } = {}): Promise<ObjectBody> {
    const item = { ...object, title: objectName(board, object), ...linkFacts(object) };
    if (!isAssetObjectType(item.type)) return item;
    const file = asset(item);
    if (!file) return item;
    if (!isDocumentType(file.mediaType)) return { ...item, asset: file };
    const source = await sources(file.id);
    if (source === undefined) return { ...object, missingSource: true };
    const capped = capText(source, Math.min(options.sourceChars ?? READ_LIMITS.sourceChars, READ_LIMITS.sourceChars));
    const sharedChars = Math.min(options.sharedChars ?? SHARED_READ_CHARS, SHARED_READ_CHARS);
    const store = file.mediaType === HTML_TYPE && stores ? sharedValues(await stores({ objectId: object.id, incarnation: object.incarnation }), sharedChars) : undefined;
    return { ...item, asset: file, source: capped, ...(capped.length < source.length ? { truncated: true } : {}), ...(store && { shared: store }) };
  }

  /** A card's shared keys and each vote with its voter's name, or `undefined` for a card with no store. Whole entries only, so a cut says what it left out. */
  function sharedValues(view: SharedView, limit: number) {
    if (view.revision === 0) return undefined;
    const keys = Object.entries(view.keys);
    const owned = Object.entries(view.owned).map(([participantId, value]) => {
      const name = Object.hasOwn(board.participants, participantId) ? board.participants[participantId]!.name : undefined;
      return { participantId, ...(name !== undefined && { name }), value };
    });
    // Leaves room for the wrapper and the cut report, which are counted below.
    let room = limit - 80;
    const fit = <T>(entries: T[], size: (entry: T) => number) => {
      const kept: T[] = [];
      for (const entry of entries) {
        const need = size(entry) + 1;
        if (need > room) break;
        room -= need;
        kept.push(entry);
      }
      return kept;
    };
    const keptKeys = fit(keys, ([key, value]) => JSON.stringify(key).length + JSON.stringify(value).length + 1);
    const keptOwned = fit(owned, entry => JSON.stringify(entry).length);
    const omitted = { keys: keys.length - keptKeys.length, owned: owned.length - keptOwned.length };
    return { keys: Object.fromEntries(keptKeys), owned: keptOwned, ...(omitted.keys + omitted.owned > 0 && { truncated: true, omitted }) };
  }

  async function documentSource(id: string): Promise<{ error: ToolError } | { file: NonNullable<ReturnType<typeof asset>>; source: string }> {
    const object = objects.get(id);
    if (!object) return missingIds(board, [id]);
    const file = object.type === 'document' ? asset(object) : undefined;
    if (!file || !isDocumentType(file.mediaType)) {
      return { error: { code: 'invalid_arguments', message: 'Send the ID of a Markdown or HTML document.', details: { path: 'arguments/id' } } };
    }
    const source = await sources(file.id);
    if (source === undefined) return { error: { code: 'file_not_found', message: `The source file for ${JSON.stringify(id)} is missing.`, details: { id, assetId: file.id } } };
    return { file, source };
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

    object: (id: string) => objects.get(id),
    entry,
    body,

    /** Bodies in order while their JSON fits `chars`; everything after the first that does not fit becomes an outline entry. */
    async bodies(list: BoardObject[], options: { chars: number; sharedChars?: number }): Promise<ContextPart> {
      const part: ContextPart = { items: [], omitted: [], truncated: false };
      let used = 2;
      for (const object of list) {
        if (!part.truncated) {
          const item = await body(object, options.sharedChars === undefined ? {} : { sharedChars: options.sharedChars });
          const size = JSON.stringify(item).length + (part.items.length ? 1 : 0);
          if (used + size <= options.chars) { part.items.push(item); used += size; continue; }
          part.truncated = true;
        }
        part.omitted.push(entry(object));
      }
      return part;
    },

    /** Object and connector entries in board order, optionally only those inside a section or group. */
    outline(options: PageOptions & { within?: string | undefined }): ViewResult<{ revision: number; entries: OutlineEntry[]; next?: string }> {
      const scope = ['board_outline', options.within];
      const offset = paging.offset(scope, options.cursor);
      if (typeof offset !== 'number') return offset;
      const size = pageLimit(options.limit, READ_LIMITS.outlinePage);
      if (typeof size !== 'number') return size;
      let members: Set<string> | undefined;
      if (options.within !== undefined) {
        const container = objects.get(options.within);
        if (!container) return missingIds(board, [options.within]);
        const problem = containerProblem(container);
        if (problem) return problem;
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
      for (const [at, id] of ids.slice(offset).entries()) {
        const index = offset + at;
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

    /** A part of a document's source: from a line or an offset, up to `length` characters. */
    async readSource(id: string, range: { offset?: number | undefined; startLine?: number | undefined; endLine?: number | undefined; length: number }): Promise<ViewResult<unknown>> {
      const found = await documentSource(id);
      if ('error' in found) return found;
      const { file, source } = found;
      const stats = text.sourceStats(source);
      let offset = range.offset ?? 0;
      let end = source.length;
      if (range.startLine !== undefined) {
        const start = text.lineOffset(source, range.startLine);
        if (start === undefined) return { error: { code: 'invalid_arguments', message: `The document has ${stats.totalLines} lines.`, details: { path: 'arguments/startLine', ...stats } } };
        offset = start;
        if (range.endLine !== undefined) end = text.lineOffset(source, range.endLine + 1) ?? source.length;
      } else if (offset > source.length) {
        return { error: { code: 'invalid_arguments', message: `The document has ${stats.totalChars} characters.`, details: { path: 'arguments/offset', ...stats } } };
      }
      return { revision: board.revision, id, assetId: file.id, name: file.name, mediaType: file.mediaType, ...text.slice(source, offset, range.length, end) };
    },

    /** The map of a document: headings, landmarks, ids, scripts and styles with their line ranges, for `read_document` ranges. */
    async outlineSource(id: string): Promise<ViewResult<unknown>> {
      const found = await documentSource(id);
      if ('error' in found) return found;
      const { file, source } = found;
      const { entries, ...rest } = outline(source, file.mediaType);
      return { revision: board.revision, id, assetId: file.id, name: file.name, mediaType: file.mediaType, ...text.sourceStats(source), outline: entries, ...rest };
    },

    /** Matches of a literal or a regular expression in a document's source, with line numbers and excerpts. */
    async searchSource(id: string, query: { pattern: RegExp; limit: number; regex?: boolean }): Promise<ViewResult<unknown>> {
      const found = await documentSource(id);
      if ('error' in found) return found;
      try {
        const result = query.regex ? await text.searchWithin(found.source, query.pattern, query.limit) : text.search(found.source, query.pattern, query.limit);
        return { revision: board.revision, id, assetId: found.file.id, ...result };
      } catch (error) {
        if (!(error instanceof text.SearchTimeout)) throw error;
        return { error: { code: 'search_timeout', message: `The regular expression took longer than ${error.timeoutMs} ms and was stopped. Simplify the pattern (avoid nested repeats such as (a+)+) or search plain text without regex.`, details: { id, timeoutMs: error.timeoutMs } } };
      }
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
      for (const [at, candidate] of candidates.slice(offset).entries()) {
        const index = offset + at;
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

const firstLine = (value: string) => value.split(/[\r\n\u2028\u2029]/, 1).join('');

/** What an agent reads of a link card beside its content: the address, the whole title and the kind of page. FRAMES never reads the page itself. */
function linkFacts(object: BoardObject) {
  const { url, text } = object.content;
  return object.type === 'link' && typeof url === 'string' ? { url, title: text || linkHost(url), kind: linkKind(url)?.label ?? 'Web page' } : {};
}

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


function matchExcerpt(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match) return undefined;
  const hitLength = [...match[0]].length;
  const beforeCount = Math.floor((200 - hitLength) / 2);
  const before = [...text.slice(Math.max(0, match.index - beforeCount * 2), match.index)];
  const prefix = before.slice(Math.max(0, before.length - beforeCount)).join('');
  return capText(prefix + text.slice(match.index, match.index + 400), 200);
}
