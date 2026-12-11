import { isRecord as record } from '../domain/validation';
import type { Board } from '../domain/board';
import { agentReviews } from '../domain/agent-review';

/** Canvas navigation for the oldest undecided review on each visible object. */
export function pendingReviews(board: Board): Map<string, { objectId: string | null; requestId: string }> {
  const links = new Map<string, { objectId: string | null; requestId: string }>();
  for (const review of agentReviews(board)) {
    if (!review.decision && review.objectId && review.link && !links.has(review.objectId)) links.set(review.objectId, review.link);
  }
  return links;
}

export type Part = { text: string; changed?: true };
const geometryKeys: [string, string][] = [['x', 'x'], ['y', 'y'], ['width', 'w'], ['height', 'h'], ['rotation', 'rotation']];

/** A value as people read it. A partial proposal shows only the parts it changes, so `keys` limits the current value to those. */
function describe(field: string, value: unknown, keys?: string[]): string {
  if (value === null || value === undefined) return field === 'parent' ? 'None' : 'Removed';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (field === 'geometry' && record(value)) return geometryKeys.filter(([key]) => (keys ?? Object.keys(value)).includes(key) && value[key] !== undefined)
    .map(([key, label]) => `${label} ${value[key]}${key === 'rotation' ? '°' : ''}`).join('  ');
  if (record(value)) return Object.keys(value).filter(key => !keys || keys.includes(key)).map(key => `${key} ${typeof value[key] === 'object' ? JSON.stringify(value[key]) : value[key]}`).join('  ');
  return JSON.stringify(value);
}

/** Both sides of a conflict, with the words each changes marked. */
export function compare(field: string, current: unknown, proposed: unknown): { current: Part[]; proposed: Part[] } {
  const keys = record(proposed) && record(current) ? Object.keys(proposed) : undefined;
  const a = describe(field, current, keys).split(/(\s+)/).filter(Boolean), b = describe(field, proposed).split(/(\s+)/).filter(Boolean);
  // Very long values are compared whole rather than word by word, so the panel stays responsive.
  if (a.length * b.length > 250_000) return { current: [{ text: a.join(''), changed: true }], proposed: [{ text: b.join(''), changed: true }] };
  // Longest common subsequence of words; whitespace runs always count as shared.
  const same = (x: string, y: string) => x === y || (!x.trim() && !y.trim());
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  // A missing suffix has no shared words, including the final row and column.
  const score = (i: number, j: number) => table[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    const row = table.at(i);
    if (!row) continue;
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = same(a[i] ?? '', b[j] ?? '') ? score(i + 1, j + 1) + 1 : Math.max(score(i + 1, j), score(i, j + 1));
    }
  }
  const left: Part[] = [], right: Part[] = [];
  const push = (parts: Part[], text: string, changed: boolean) => {
    const last = parts.at(-1);
    if (last && !!last.changed === changed) last.text += text; else parts.push(changed ? { text, changed: true } : { text });
  };
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const current = a.at(i), proposed = b.at(j);
    if (current !== undefined && proposed !== undefined && same(current, proposed)) { push(left, current, false); push(right, proposed, false); i++; j++; }
    else if (proposed !== undefined && (current === undefined || score(i, j + 1) >= score(i + 1, j))) { push(right, proposed, true); j++; }
    else if (current !== undefined) { push(left, current, true); i++; }
    else break;
  }
  return { current: joined(left), proposed: joined(right) };
}
/** Joins changes separated only by a space, so a changed phrase reads as one mark. */
function joined(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (const part of parts) {
    const gap = out.at(-1), before = out.at(-2);
    if (part.changed && gap && !gap.changed && !gap.text.trim() && before?.changed) { out.pop(); before.text += gap.text + part.text; }
    else out.push({ ...part });
  }
  return out;
}
