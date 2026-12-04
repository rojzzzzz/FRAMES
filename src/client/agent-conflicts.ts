import { isRecord as record } from '../domain/validation';
import { agentTasks } from '../domain/agent-task';
import { canApplyConflict, canRestoreText, conflictTarget, decisionOn, type AgentConflict, type Board, type HistoryEntry, type Resolution } from '../domain/board';

/** A held-back proposal or a review of an applied text change. */
export type ConflictView = {
  revision: number; id: string; field: string; reason?: AgentConflict['reason'];
  applied?: { before: unknown; after: unknown };
  /** The board object to open from the task, while it is on the board. */
  objectId?: string;
  current: unknown; proposed: unknown;
  /** The field's revision this comparison shows; a decision is made against it. */
  against: number;
  applicable: boolean;
  decision?: { choice: Resolution['choice']; by: string; at: string };
};

/** The decisions an agent task left for collaborators, oldest first. */
export function taskConflicts(board: Board, taskId: string): ConflictView[] {
  return board.history.filter(entry => entry.taskId === taskId).flatMap(entry => [...(entry.conflicts ?? []).map(conflict => {
    const target = conflictTarget(board, conflict), decided = decisionOn(board, { revision: entry.revision, id: conflict.id, field: conflict.field });
    return {
      revision: entry.revision, id: conflict.id, field: conflict.field, reason: conflict.reason,
      objectId: board.objects.some(o => o.id === conflict.id) ? conflict.id : undefined,
      current: target.exists ? target.value : null, proposed: conflict.proposed, against: target.version,
      applicable: canApplyConflict(board, conflict, target),
      ...(decided ? { decision: { choice: decided.resolution!.choice, by: decided.actorId, at: decided.timestamp } } : {}),
    };
  }), ...textReviews(board, entry)]);
}

function textReviews(board: Board, entry: HistoryEntry): ConflictView[] {
  return entry.effects.filter(effect => effect.reviewText).map(effect => {
    const key = { revision: entry.revision, id: effect.objectId!, field: 'text' };
    const target = conflictTarget(board, key), decided = decisionOn(board, key);
    return {
      ...key, objectId: target.incarnation === effect.incarnation ? key.id : undefined,
      current: target.value, proposed: effect.after.value, against: target.version,
      applied: { before: effect.before.value, after: effect.after.value },
      applicable: canRestoreText(board, entry, effect),
      ...(decided ? { decision: { choice: decided.resolution!.choice, by: decided.actorId, at: decided.timestamp } } : {}),
    };
  });
}

/** Reviews of agent text changes made outside any request, shown on the object they changed. */
export function standaloneTextReviews(board: Board, objectId: string): ConflictView[] {
  const tasks = agentTasks(board);
  return board.history.flatMap(entry => entry.effects.some(effect => effect.reviewText && effect.objectId === objectId) && !(entry.taskId && tasks.has(entry.taskId))
    ? textReviews(board, entry).filter(review => review.objectId === objectId) : []);
}

/** Objects with an undecided agent change, each mapped to the discussion and request that hold the decision. */
export function pendingReviews(board: Board): Map<string, { objectId: string | null; requestId: string }> {
  const reviews = new Map<string, { objectId: string | null; requestId: string }>(), tasks = agentTasks(board);
  for (const entry of board.history) {
    if (!entry.conflicts?.length && !entry.effects.some(effect => effect.reviewText)) continue;
    const discussion = entry.taskId ? tasks.get(entry.taskId)?.discussion : undefined;
    for (const conflict of discussion ? entry.conflicts ?? [] : []) {
      if (reviews.has(conflict.id) || !board.objects.some(o => o.id === conflict.id) ||
        decisionOn(board, { revision: entry.revision, id: conflict.id, field: conflict.field })) continue;
      reviews.set(conflict.id, { objectId: discussion!.origin.objectId, requestId: entry.taskId! });
    }
    for (const effect of entry.effects) {
      if (!effect.reviewText) continue;
      const id = effect.objectId!;
      if (reviews.has(id) || !board.objects.some(o => o.id === id && o.incarnation === effect.incarnation) ||
        decisionOn(board, { revision: entry.revision, id, field: 'text' })) continue;
      reviews.set(id, {
        objectId: discussion ? discussion.origin.objectId : id,
        requestId: discussion ? entry.taskId! : entry.id,
      });
    }
  }
  return reviews;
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
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    table[i][j] = same(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const left: Part[] = [], right: Part[] = [];
  const push = (parts: Part[], text: string, changed: boolean) => {
    const last = parts.at(-1);
    if (last && !!last.changed === changed) last.text += text; else parts.push(changed ? { text, changed: true } : { text });
  };
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(a[i], b[j])) { push(left, a[i++], false); push(right, b[j++], false); }
    else if (j < b.length && (i >= a.length || table[i][j + 1] >= table[i + 1][j])) push(right, b[j++], true);
    else push(left, a[i++], true);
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
