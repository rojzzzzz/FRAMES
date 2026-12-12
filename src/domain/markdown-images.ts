export const fence = /^ {0,3}(`{3,}|~{3,})/;
const linkDefinition = /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?(\S+?)>?(?:\s+["'(](.*)["')])?\s*$/;
const footnoteDefinition = /^ {0,3}\[\^([^\]]+)\]:\s*(.*)$/;
export const label = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

export function markdownDefinitions(source: string) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [], prose: string[] = [];
  const links = new Map<string, { href: string; title?: string | undefined }>(), footnotes = new Map<string, string>();
  let open = '';
  for (const line of lines) {
    const marker = line.match(fence)?.[1];
    if (open) {
      if (marker && marker[0] === open[0] && marker.length >= open.length) open = '';
      kept.push(line);
      continue;
    }
    if (marker) { open = marker; kept.push(line); continue; }
    const footnote = line.match(footnoteDefinition), link = line.match(linkDefinition);
    // Both definitions always capture a label and body; an empty footnote body is valid.
    if (footnote) {
      footnotes.set(label(footnote[1]!), footnote[2]!);
    } else if (link) {
      const name = label(link[1]!);
      if (!links.has(name)) links.set(name, { href: link[2]!, title: link[3] });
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
  // The first capture is required, even when the alt text is empty.
  for (const [, inner, direct, reference] of text.matchAll(/!\[([^\]]*)\](?:\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))*)>?[^)]*\)|\[([^\]]*)\])?/g)) {
    const path = direct ?? links.get(label(reference || inner!))?.href;
    if (path && !/^[a-z][a-z0-9+.-]*:/i.test(path)) paths.add(path);
  }
  return [...paths];
}
