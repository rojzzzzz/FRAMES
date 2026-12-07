import { Worker } from 'node:worker_threads';

/** Text operations on a document's source, in UTF-16 characters and `\n`-separated lines. Pure, so reading, searching and editing agree. */

export type SourceStats = { totalChars: number; totalLines: number };
export const sourceStats = (source: string): SourceStats => {
  let newlines = 0;
  for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) newlines += 1;
  return { totalChars: source.length, totalLines: source === '' ? 0 : newlines + (source.endsWith('\n') ? 0 : 1) };
};

/** The offset where 1-based `line` starts, or `undefined` past the last line. */
export function lineOffset(source: string, line: number): number | undefined {
  let at = 0;
  for (let current = 1; current < line; current += 1) {
    const next = source.indexOf('\n', at);
    if (next === -1) return undefined;
    at = next + 1;
  }
  return at < source.length || (at === 0 && line === 1) ? at : undefined;
}

/** The 1-based line holding `offset`. */
export function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let at = source.indexOf('\n'); at !== -1 && at < offset; at = source.indexOf('\n', at + 1)) line += 1;
  return line;
}

const safeEnd = (source: string, end: number) => end > 0 && end < source.length && /[\uD800-\uDBFF]/.test(source[end - 1]) ? end - 1 : end;

export type SourcePart = SourceStats & { offset: number; length: number; startLine: number; endLine: number; source: string; nextOffset?: number };

/**
 * Up to `length` characters from `offset`, stopping before `endOffset` when given. Cuts at a line end when the cap falls
 * inside a line and the part holds more than that line, so a continuation starts on a fresh line.
 */
export function slice(source: string, offset: number, length: number, endOffset = source.length): SourcePart {
  const limit = Math.min(endOffset, offset + length);
  let end = limit;
  if (limit < endOffset) {
    const lineEnd = source.lastIndexOf('\n', limit - 1);
    end = lineEnd >= offset ? lineEnd + 1 : safeEnd(source, limit);
  }
  const text = source.slice(offset, end);
  return {
    ...sourceStats(source), offset, length: text.length, source: text,
    startLine: lineAt(source, offset), endLine: lineAt(source, Math.max(offset, end - 1)),
    ...(end < source.length && end < endOffset ? { nextOffset: end } : {}),
  };
}

export type SourceMatch = { line: number; column: number; offset: number; length: number; text: string };
export type SourceSearch = SourceStats & { count: number; matches: SourceMatch[]; truncated?: true };
const CONTEXT = 60;
const MAX_COUNT = 10_000;

/** Where `pattern` matches `source`, as [index, length] pairs, empty matches skipped, counted up to MAX_COUNT. */
export function scan(source: string, pattern: RegExp): [number, number][] {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const finder = new RegExp(pattern.source, flags);
  const hits: [number, number][] = [];
  for (let hit = finder.exec(source); hit && hits.length < MAX_COUNT; hit = finder.exec(source)) {
    if (hit[0] === '') { finder.lastIndex += 1; continue; }
    hits.push([hit.index, hit[0].length]);
  }
  return hits;
}

/** Line numbers and excerpts for the first `limit` hits. */
function describe(source: string, hits: [number, number][], limit: number): SourceSearch {
  const matches: SourceMatch[] = [];
  let line = 1;
  let lineStart = 0;
  let scanned = 0;
  for (const [index, length] of hits.slice(0, limit)) {
    for (let at = source.indexOf('\n', scanned); at !== -1 && at < index; at = source.indexOf('\n', scanned)) {
      line += 1; lineStart = at + 1; scanned = at + 1;
    }
    const lineEnd = source.indexOf('\n', index);
    const end = lineEnd === -1 ? source.length : lineEnd;
    const from = Math.max(lineStart, index - CONTEXT);
    const to = Math.min(end, index + Math.min(length, 200) + CONTEXT);
    matches.push({ line, column: index - lineStart + 1, offset: index, length, text: source.slice(from, to).replace(/\r$/, '') });
  }
  return { ...sourceStats(source), count: hits.length, matches, ...(hits.length > matches.length ? { truncated: true as const } : {}) };
}

export function search(source: string, pattern: RegExp, limit: number): SourceSearch {
  return describe(source, scan(source, pattern), limit);
}

export const SEARCH_TIMEOUT_MS = 2000;
export class SearchTimeout extends Error {
  constructor(readonly timeoutMs: number) { super(`The search took longer than ${timeoutMs} ms and was stopped.`); }
}

// The same loop as `scan`, as plain JavaScript so the worker needs no file beside this module.
const SCAN_WORKER = `
const { parentPort, workerData: { source, pattern, flags, max } } = require('node:worker_threads');
const finder = new RegExp(pattern, flags);
const hits = [];
for (let hit = finder.exec(source); hit && hits.length < max; hit = finder.exec(source)) {
  if (hit[0] === '') { finder.lastIndex += 1; continue; }
  hits.push([hit.index, hit[0].length]);
}
parentPort.postMessage(hits);
`;

/**
 * Like `search`, but the pattern runs in a worker thread that is terminated after `timeoutMs`, so a pattern with
 * catastrophic backtracking cannot hold up the host. Throws SearchTimeout. Use `search` for literal text.
 */
export function searchWithin(source: string, pattern: RegExp, limit: number, timeoutMs = SEARCH_TIMEOUT_MS): Promise<SourceSearch> {
  return new Promise((resolve, reject) => {
    const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    const worker = new Worker(SCAN_WORKER, { eval: true, workerData: { source, pattern: pattern.source, flags, max: MAX_COUNT } });
    const timer = setTimeout(() => { void worker.terminate(); reject(new SearchTimeout(timeoutMs)); }, timeoutMs);
    worker.once('message', (hits: [number, number][]) => { clearTimeout(timer); resolve(describe(source, hits, limit)); });
    worker.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

export type Edit = { old: string; new: string };
export class EditFailure extends Error {
  constructor(readonly index: number, readonly found: number, readonly lines: number[], message: string) { super(message); }
}

/** Applies each pair to the result of the one before; every `old` must occur exactly once. Throws EditFailure naming the pair. */
export function applyEdits(source: string, edits: Edit[]): string {
  let text = source;
  edits.forEach((edit, index) => {
    const at = text.indexOf(edit.old);
    if (at === -1) throw new EditFailure(index, 0, [], `edits/${index}/old was not found. Copy it exactly from the source, including whitespace, or search the document first.`);
    const next = text.indexOf(edit.old, at + 1);
    if (next !== -1) {
      const lines: number[] = [];
      let count = 0;
      for (let hit = at; hit !== -1; hit = text.indexOf(edit.old, hit + 1)) {
        count += 1;
        if (lines.length < 5) lines.push(lineAt(text, hit));
      }
      throw new EditFailure(index, count, lines, `edits/${index}/old was found ${count} times. Include more surrounding text so it matches once.`);
    }
    text = text.slice(0, at) + edit.new + text.slice(at + edit.old.length);
  });
  return text;
}
