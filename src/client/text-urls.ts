export type UrlSpan = { start: number; end: number; url: string };

const CODE = /(`+)[\s\S]*?\1|(~{3,})[\s\S]*?\2/g;
const URL_START = /(?<![A-Za-z0-9+.\-])https?:\/\/[^\s<>"'`]+/gi;
const TRAILING = /[.,;:!?'"*~]/;

const OPENER: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const count = (text: string, character: string) => text.split(character).length - 1;

/** A trailing `)`, `]` or `}` belongs to the address only when the address opened it. */
function trim(candidate: string) {
  let end = candidate.length;
  for (; end > 0; end--) {
    const last = candidate[end - 1]!, kept = candidate.slice(0, end), opener = OPENER[last];
    const ends = opener ? count(kept, last) > count(kept, opener) : TRAILING.test(last);
    if (!ends) break;
  }
  return candidate.slice(0, end);
}

/** The http and https addresses in typed text, outside code spans, without the punctuation that ends a sentence. */
export function findUrls(text: string): UrlSpan[] {
  const code = [...text.matchAll(CODE)].map(match => [match.index, match.index + match[0].length] as const), spans: UrlSpan[] = [];
  for (const match of text.matchAll(URL_START)) {
    const start = match.index;
    if (code.some(([from, to]) => start >= from && start < to)) continue;
    const address = trim(match[0]);
    let parsed: URL;
    try { parsed = new URL(address); } catch { continue; }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname || !/[A-Za-z0-9]/.test(parsed.hostname)) continue;
    spans.push({ start, end: start + address.length, url: address });
  }
  return spans;
}
