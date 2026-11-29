import { Fragment, memo, type CSSProperties, type ReactNode } from 'react';

/**
 * Renders Markdown as static React elements. Nothing is parsed as HTML, so markup in a document
 * shows as its text; links open only web and mail addresses, and images come only from `image`.
 */
export const Markdown = memo(function Markdown({ source, image }: { source: string; image: (path: string) => string | undefined }) {
  const document = parse(source);
  const inline = (text: string) => inlines(text, { ...document, image });
  const footnotes = [...document.footnotes.keys()];
  return <>
    {blocks(document.blocks, inline)}
    {footnotes.length > 0 && <ol className="footnotes">{footnotes.map(label => <li key={label}>{inline(document.footnotes.get(label)!)}</li>)}</ol>}
  </>;
});

type Align = 'left' | 'center' | 'right' | undefined;
type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'list'; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { kind: 'table'; align: Align[]; head: string[]; rows: string[][] };
type Links = { links: Map<string, { href: string; title?: string }>; footnotes: Map<string, string>; numbers: Map<string, number> };

const fence = /^ {0,3}(`{3,}|~{3,})/;
const heading = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const rule = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const quote = /^ {0,3}> ?/;
const bullet = /^( *)([-*+]|\d{1,9}[.)])(\s+|$)/;
const delimiterRow = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const linkDefinition = /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?(\S+?)>?(?:\s+["'(](.*)["')])?\s*$/;
const footnoteDefinition = /^ {0,3}\[\^([^\]]+)\]:\s*(.*)$/;
const label = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

function parse(source: string) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n'), kept: string[] = [];
  const links: Links['links'] = new Map(), footnotes = new Map<string, string>();
  for (let i = 0, open = ''; i < lines.length; i++) {
    const line = lines[i], marker = line.match(fence)?.[1];
    if (open) { if (marker?.[0] === open[0] && marker.length >= open.length) open = ''; kept.push(line); continue; }
    if (marker) { open = marker; kept.push(line); continue; }
    const footnote = line.match(footnoteDefinition), link = line.match(linkDefinition);
    if (footnote) footnotes.set(label(footnote[1]), footnote[2]);
    else if (link) { if (!links.has(label(link[1]))) links.set(label(link[1]), { href: link[2], title: link[3] }); }
    else kept.push(line);
  }
  // Footnotes are numbered in the order the text first cites them.
  const numbers = new Map<string, number>(), ordered = new Map<string, string>();
  for (const [, cited] of kept.join('\n').matchAll(/\[\^([^\]]+)\]/g)) {
    const key = label(cited);
    if (footnotes.has(key) && !numbers.has(key)) { numbers.set(key, numbers.size + 1); ordered.set(key, footnotes.get(key)!); }
  }
  return { blocks: parseBlocks(kept), links, footnotes: ordered, numbers };
}

function startsBlock(line: string, next?: string) {
  return fence.test(line) || heading.test(line) || rule.test(line) || quote.test(line) || /^( *)([-*+]|1[.)])\s+\S/.test(line) || (line.includes('|') && next !== undefined && delimiterRow.test(next));
}
function parseBlocks(lines: string[]): Block[] {
  const result: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const open = line.match(fence)?.[1];
    if (open) {
      const code: string[] = [];
      for (i++; i < lines.length; i++) { const close = lines[i].match(fence)?.[1]; if (close?.[0] === open[0] && close.length >= open.length && !lines[i].trim().slice(close.length)) { i++; break; } code.push(lines[i]); }
      result.push({ kind: 'code', text: code.join('\n') }); continue;
    }
    const title = line.match(heading);
    if (title) { result.push({ kind: 'heading', level: title[1].length, text: title[2] ?? '' }); i++; continue; }
    if (rule.test(line)) { result.push({ kind: 'rule' }); i++; continue; }
    if (quote.test(line)) {
      const quoted: string[] = [];
      for (; i < lines.length && lines[i].trim() && (quote.test(lines[i]) || !startsBlock(lines[i])); i++) quoted.push(lines[i].replace(quote, ''));
      result.push({ kind: 'quote', blocks: parseBlocks(quoted) }); continue;
    }
    const item = line.match(bullet);
    if (item) { i = parseList(lines, i, result); continue; }
    if (line.includes('|') && i + 1 < lines.length && delimiterRow.test(lines[i + 1])) {
      const align = cells(lines[i + 1]).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : undefined) as Align);
      const head = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      result.push({ kind: 'table', align, head, rows }); continue;
    }
    const text: string[] = [];
    for (; i < lines.length && lines[i].trim() && (text.length === 0 || !startsBlock(lines[i], lines[i + 1])); i++) text.push(lines[i].trim());
    result.push({ kind: 'paragraph', text: text.join('\n') });
  }
  return result;
}
function parseList(lines: string[], start: number, result: Block[]): number {
  const first = lines[start].match(bullet)!, indent = first[1].length, ordered = /\d/.test(first[2]);
  const items: string[][] = [];
  let i = start, tight = true, blank = false;
  for (; i < lines.length; i++) {
    const line = lines[i], marker = line.match(bullet);
    if (marker && marker[1].length <= indent + 1 && /\d/.test(marker[2]) === ordered) {
      if (blank && items.length) tight = false;
      items.push([line.slice(marker[0].length)]); blank = false; continue;
    }
    if (!line.trim()) { blank = true; items.at(-1)!.push(''); continue; }
    const leading = line.length - line.trimStart().length;
    if (leading > indent) { if (blank) tight = false; items.at(-1)!.push(line.slice(Math.min(leading, indent + first[2].length + 1))); blank = false; continue; }
    if (blank || startsBlock(line)) break;
    items.at(-1)!.push(line); // A lazy continuation of the item's paragraph.
  }
  while (items.length && items.at(-1)!.at(-1) === '') items.at(-1)!.pop();
  result.push({ kind: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, tight, items: items.map(parseBlocks) });
  return i;
}
function cells(row: string): string[] {
  const parts: string[] = [];
  let cell = '';
  const text = row.trim().replace(/^\|/, '');
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '|') { cell += '|'; i++; }
    else if (text[i] === '|') { parts.push(cell.trim()); cell = ''; }
    else cell += text[i];
  }
  if (cell.trim() || !text.endsWith('|')) parts.push(cell.trim());
  return parts;
}

function blocks(list: Block[], inline: (text: string) => ReactNode, tight = false): ReactNode[] {
  return list.map((block, key) => {
    switch (block.kind) {
      case 'heading': { const Tag = `h${block.level}` as 'h1'; return <Tag key={key}>{inline(block.text)}</Tag>; }
      case 'paragraph': return tight ? <span key={key}>{inline(block.text)}</span> : <p key={key}>{inline(block.text)}</p>;
      case 'code': return <pre key={key}><code>{block.text}</code></pre>;
      case 'rule': return <hr key={key}/>;
      case 'quote': return <blockquote key={key}>{blocks(block.blocks, inline)}</blockquote>;
      case 'list': {
        const items = block.items.map((item, i) => <li key={i}>{unwrap(blocks(item, inline, block.tight))}</li>);
        return block.ordered ? <ol key={key} start={block.start === 1 ? undefined : block.start}>{items}</ol> : <ul key={key}>{items}</ul>;
      }
      case 'table': {
        const style = (i: number): CSSProperties | undefined => block.align[i] ? { textAlign: block.align[i] } : undefined;
        return <table key={key}>
          <thead><tr>{block.head.map((c, i) => <th key={i} style={style(i)}>{inline(c)}</th>)}</tr></thead>
          {block.rows.length > 0 && <tbody>{block.rows.map((row, r) => <tr key={r}>{block.head.map((_, i) => <td key={i} style={style(i)}>{inline(row[i] ?? '')}</td>)}</tr>)}</tbody>}
        </table>;
      }
    }
  });
}
/** A tight list item shows its text directly, without a wrapping element. */
function unwrap(nodes: ReactNode[]): ReactNode[] {
  return nodes.map(node => node && typeof node === 'object' && 'type' in node && node.type === 'span' ? (node.props as { children: ReactNode }).children : node);
}

const decoded = (path: string) => { try { return decodeURI(path); } catch { return path; } };
const safeHref = (href: string) => /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : undefined;
function closing(text: string, from: number): number {
  for (let depth = 0, i = from; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '[') depth++;
    else if (text[i] === ']' && depth-- === 0) return i;
  }
  return -1;
}
function destination(text: string, from: number): { href: string; title?: string; end: number } | undefined {
  if (text[from] !== '(') return;
  const match = text.slice(from).match(/^\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))*)>?(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/);
  if (!match) return;
  return { href: match[1], title: match[2] ?? match[3], end: from + match[0].length };
}
function inlines(text: string, context: Links & { image: (path: string) => string | undefined }): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = '';
  const push = (node: ReactNode) => { if (plain) out.push(plain); plain = ''; out.push(node); };
  const nested = (inner: string) => inlines(inner, context);
  const link = (children: ReactNode, target: { href: string; title?: string }) => {
    const href = safeHref(target.href);
    return href ? <a key={out.length} href={href} title={target.title} target="_blank" rel="noopener noreferrer">{children}</a> : <Fragment key={out.length}>{children}</Fragment>;
  };
  for (let i = 0; i < text.length;) {
    const c = text[i], rest = text.slice(i);
    if (c === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? '')) { plain += text[i + 1]; i += 2; continue; }
    if (c === '\n') { plain += ' '; i++; continue; }
    if (c === '`') {
      const run = rest.match(/^`+/)![0], end = text.indexOf(run, i + run.length);
      if (end > 0) { push(<code key={out.length}>{text.slice(i + run.length, end).replace(/\n/g, ' ').trim()}</code>); i = end + run.length; continue; }
      plain += run; i += run.length; continue;
    }
    if (c === '<') {
      const auto = rest.match(/^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i);
      if (auto) { push(link(auto[1], { href: auto[1] })); i += auto[0].length; continue; }
    }
    if (rest.startsWith('[^')) {
      const end = text.indexOf(']', i), number = end > 0 ? context.numbers.get(label(text.slice(i + 2, end))) : undefined;
      if (number) { push(<sup key={out.length}>{number}</sup>); i = end + 1; continue; }
    }
    if (rest.startsWith('![') || c === '[') {
      const picture = c === '!', open = i + (picture ? 2 : 1), end = closing(text, open);
      if (end > 0) {
        const inner = text.slice(open, end), direct = destination(text, end + 1);
        let target: { href: string; title?: string } | undefined = direct, after = direct?.end ?? end + 1;
        if (!direct) {
          const reference = text.slice(end + 1).match(/^\[([^\]]*)\]/);
          target = context.links.get(label(reference && reference[1] ? reference[1] : inner));
          if (reference) after = end + 1 + reference[0].length;
        }
        if (target && picture) {
          const src = context.image(target.href) ?? context.image(decoded(target.href));
          push(src ? <img key={out.length} src={src} alt={inner} title={target.title} loading="lazy" draggable={false}/> : `[${inner}]`);
          i = after; continue;
        }
        if (target) { push(link(nested(inner), target)); i = after; continue; }
      }
    }
    const emphasis = rest.match(/^(\*\*\*|___|\*\*|__|\*|_|~~)/)?.[1];
    if (emphasis && !(emphasis[0] === '_' && /\w/.test(text[i - 1] ?? '')) && /\S/.test(text[i + emphasis.length] ?? '')) {
      const end = findClosing(text, emphasis, i + emphasis.length);
      if (end > 0) {
        const inner = nested(text.slice(i + emphasis.length, end)), key = out.length;
        push(emphasis === '~~' ? <del key={key}>{inner}</del> : emphasis.length === 3 ? <strong key={key}><em>{inner}</em></strong> : emphasis.length === 2 ? <strong key={key}>{inner}</strong> : <em key={key}>{inner}</em>);
        i = end + emphasis.length; continue;
      }
    }
    plain += c; i++;
  }
  if (plain) out.push(plain);
  return out;
}
function findClosing(text: string, delimiter: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '`') { const run = text.slice(i).match(/^`+/)![0], end = text.indexOf(run, i + run.length); if (end > 0) { i = end + run.length - 1; continue; } }
    if (text.startsWith(delimiter, i) && /\S/.test(text[i - 1]) && (delimiter.length > 1 || text[i + 1] !== delimiter) &&
      !(delimiter[0] === '_' && /\w/.test(text[i + delimiter.length] ?? ''))) return i;
    if (delimiter.length === 1 && text.startsWith(delimiter.repeat(2), i)) i++;
  }
  return -1;
}

/** The image paths a Markdown text shows, as written in it: `figures/chart.png` for `![Chart](figures/chart.png)`. */
export function imagePaths(source: string): string[] {
  const { links } = parse(source), paths = new Set<string>();
  for (const [, inner, direct, reference] of source.matchAll(/!\[([^\]]*)\](?:\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))*)>?[^)]*\)|\[([^\]]*)\])?/g)) {
    const path = direct ?? links.get(label(reference || inner))?.href;
    if (path && !/^[a-z][a-z0-9+.-]*:/i.test(path)) paths.add(path);
  }
  return [...paths];
}
