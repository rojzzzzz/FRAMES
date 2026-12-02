export const fence = /^ {0,3}(`{3,}|~{3,})/;
const linkDefinition = /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?(\S+?)>?(?:\s+["'(](.*)["')])?\s*$/;
const footnoteDefinition = /^ {0,3}\[\^([^\]]+)\]:\s*(.*)$/;
export const label = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

export function markdownDefinitions(source: string) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [], prose: string[] = [];
  const links = new Map<string, { href: string; title?: string }>(), footnotes = new Map<string, string>();
  for (let i = 0, open = ''; i < lines.length; i++) {
    const line = lines[i], marker = line.match(fence)?.[1];
    if (open) {
      if (marker?.[0] === open[0] && marker.length >= open.length) open = '';
      kept.push(line);
      continue;
    }
    if (marker) { open = marker; kept.push(line); continue; }
    const footnote = line.match(footnoteDefinition), link = line.match(linkDefinition);
    if (footnote) footnotes.set(label(footnote[1]), footnote[2]);
    else if (link) {
      if (!links.has(label(link[1]))) links.set(label(link[1]), { href: link[2], title: link[3] });
    } else {
      kept.push(line);
      prose.push(line);
    }
  }
  return { kept, prose, links, footnotes };
}

/** The local image links a Markdown document names outside code examples. */
export function imagePaths(source: string): string[] {
  const { links, prose, footnotes } = markdownDefinitions(source), paths = new Set<string>();
  const text = [...prose, ...footnotes.values()].join('\n')
    .replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '')
    .replace(/\\!/g, '');
  for (const [, inner, direct, reference] of text.matchAll(/!\[([^\]]*)\](?:\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))*)>?[^)]*\)|\[([^\]]*)\])?/g)) {
    const path = direct ?? links.get(label(reference || inner))?.href;
    if (path && !/^[a-z][a-z0-9+.-]*:/i.test(path)) paths.add(path);
  }
  return [...paths];
}
