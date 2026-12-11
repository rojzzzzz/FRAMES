import { parse } from 'parse5';
import { sourceStats } from './document-source.ts';

/** One place in a document an agent can jump to: `line` to `endLine` (1-based, inclusive) is what `read_document` takes as a range. */
type OutlineItem = { tag: string; line: number; endLine: number; id?: string; text?: string; src?: string; chars?: number };
export type DocumentOutline = { entries: OutlineItem[]; total: number; truncated?: true };

const OUTLINE_MAX_ENTRIES = 150;
const LANDMARKS = new Set(['header', 'nav', 'main', 'aside', 'footer', 'section', 'article', 'form', 'dialog']);
const HEADING = /^h[1-6]$/;
const TEXT_CHARS = 80;

type Node = { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[]; sourceCodeLocation?: { startLine: number; endLine: number } | null };

const clip = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TEXT_CHARS ? flat.slice(0, TEXT_CHARS - 1) + '…' : flat;
};

function textOf(node: Node): string {
  if (node.nodeName === '#text') return node.value ?? '';
  return (node.childNodes ?? []).map(textOf).join('');
}

function htmlItems(source: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const visit = (node: Node) => {
    const tag = node.tagName;
    const place = node.sourceCodeLocation;
    if (tag && place) {
      const attribute = (name: string) => node.attrs?.find(item => item.name === name)?.value;
      const id = attribute('id');
      const item: OutlineItem = { tag, line: place.startLine, endLine: place.endLine };
      if (id) item.id = id;
      if (tag === 'script' || tag === 'style') {
        const src = attribute('src');
        if (src) item.src = src.length > 200 ? src.slice(0, 199) + '…' : src;
        const chars = textOf(node).length;
        if (chars > 0) item.chars = chars;
        items.push(item);
      } else if (HEADING.test(tag)) {
        item.text = clip(textOf(node));
        items.push(item);
      } else if (LANDMARKS.has(tag) || id) {
        items.push(item);
      }
    }
    if (tag !== 'script' && tag !== 'style') (node.childNodes ?? []).forEach(visit);
  };
  visit(parse(source, { sourceCodeLocationInfo: true }) as unknown as Node);
  return items;
}

function markdownItems(source: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const last = sourceStats(source).totalLines;
  let fence: string | undefined;
  source.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) { fence = fence === undefined ? marker : line.trimStart().startsWith(fence) && marker.length >= fence.length ? undefined : fence; return; }
    if (fence !== undefined) return;
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) {
      const [, marks = '', text = ''] = heading;
      items.push({ tag: 'h' + marks.length, line: index + 1, endLine: last, text: clip(text) });
    }
  });
  items.forEach((item, at) => {
    const level = Number(item.tag.slice(1));
    const next = items.slice(at + 1).find(other => Number(other.tag.slice(1)) <= level);
    if (next) item.endLine = next.line - 1;
  });
  return items;
}

/**
 * The map of a document: HTML elements with ids, headings, landmarks, and script and style blocks; Markdown headings with
 * their section's lines. Past OUTLINE_MAX_ENTRIES, plain id elements are dropped first, then the tail, and `truncated` is set.
 */
export function outline(source: string, mediaType: string): DocumentOutline {
  const all = mediaType === 'text/html' ? htmlItems(source) : markdownItems(source);
  let entries = all;
  if (entries.length > OUTLINE_MAX_ENTRIES) entries = entries.filter(item => !item.id || item.tag === 'script' || item.tag === 'style' || HEADING.test(item.tag) || LANDMARKS.has(item.tag));
  if (entries.length > OUTLINE_MAX_ENTRIES) entries = entries.slice(0, OUTLINE_MAX_ENTRIES);
  return { entries, total: all.length, ...(entries.length < all.length ? { truncated: true as const } : {}) };
}
