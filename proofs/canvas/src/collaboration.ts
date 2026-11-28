import { parseBoard, type Board, type BoardNode } from './document.ts';

export type Actor = { id: string; name: string; kind: 'human' | 'agent' };
export type Target = { kind: 'node' | 'edge'; id: string; path: string[] };
export type Cell = { exists: boolean; value?: unknown; index?: number };
export type Proposal = { target: Target; expected: number; incarnation: number; after: Cell };
export type Change = Proposal & { before: Cell; beforeVersion: number; writtenAt: number };
export type Conflict = { id: string; target: Target; reason: string; expected: number; actual: number; current: Cell; proposed: Cell; taskId?: string };
export type Entry = { id: string; revision: number; kind: 'edit' | 'task' | 'release' | 'undo'; actor: Actor; taskId?: string; timestamp: string; changes: Change[]; conflicts: Conflict[] };
export type Task = { id: string; actor: Actor; requestedBy: Actor; label: string; status: 'running' | 'complete' | 'undone' | 'partial'; pending: Proposal[]; undoEntry?: string };
export type Snapshot = {
  format: 'frames-collaboration-proof'; version: 1; revision: number; baseBoard: Board; board: Board;
  versions: Record<string, number>; incarnations: Record<string, number>; history: Entry[]; tasks: Task[];
  [key: string]: unknown;
};
const copy = <T,>(value: T): T => structuredClone(value);
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && equal((a as any)[k], (b as any)[k]));
}
export const key = (t: Target) => JSON.stringify([t.kind, t.id, ...t.path]);
const entityKey = (t: Target) => key({ ...t, path: [] });
export const versionAt = (s: Snapshot, t: Target) => s.versions[key(t)] ?? 0;
export const incarnationAt = (s: Snapshot, t: Target) => s.incarnations[entityKey(t)] ?? 0;
const items = (s: Snapshot, t: Target) => t.kind === 'node' ? s.board.nodes : s.board.edges;
export function read(s: Snapshot, t: Target): Cell {
  const list = items(s, t), index = list.findIndex(n => n.id === t.id);
  if (index < 0) return { exists: false };
  let value: any = list[index];
  for (const segment of t.path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, segment)) return { exists: false };
    value = value[segment];
  }
  return t.path.length ? { exists: true, value: copy(value) } : { exists: true, value: copy(value), index };
}
export function propose(s: Snapshot, t: Target, after: Cell): Proposal {
  return { target: copy(t), expected: versionAt(s, t), incarnation: incarnationAt(s, t), after: copy(after) };
}
export const field = (id: string, ...path: string[]): Target => ({ kind: 'node', id, path });
export function fresh(board: Board): Snapshot {
  return { format: 'frames-collaboration-proof', version: 1, revision: 0, baseBoard: copy(board), board: copy(board), versions: {}, incarnations: {}, history: [], tasks: [] };
}
function write(s: Snapshot, t: Target, cell: Cell, revision: number) {
  const list = items(s, t), index = list.findIndex(n => n.id === t.id);
  if (!t.path.length) {
    if (index >= 0) list.splice(index, 1);
    if (cell.exists) list.splice(Math.min(cell.index ?? list.length, list.length), 0, copy(cell.value) as any);
    s.incarnations[entityKey(t)] = revision;
  } else {
    if (index < 0) throw new Error('Object no longer exists.');
    let parent: any = list[index];
    for (const segment of t.path.slice(0, -1)) {
      if (!parent[segment] || typeof parent[segment] !== 'object' || Array.isArray(parent[segment])) throw new Error('Invalid field path.');
      parent = parent[segment];
    }
    const name = t.path.at(-1)!;
    if (cell.exists) parent[name] = copy(cell.value); else delete parent[name];
  }
  s.versions[key(t)] = revision;
  // The whole-object clock also changes on every field write. Deleting an
  // agent-created object must account for every later edit to that object.
  s.versions[entityKey(t)] = revision;
}
function validateTarget(t: Target) {
  if (!t || !['node', 'edge'].includes(t.kind) || typeof t.id !== 'string' || !t.id || !Array.isArray(t.path) ||
      t.path.some(p => typeof p !== 'string' || !p || ['__proto__', 'constructor', 'prototype', 'id', 'parentId'].includes(p))) throw new Error('Invalid change target.');
  if (t.path.length && !['data', 'position', 'width', 'height', 'style'].includes(t.path[0])) throw new Error('Unsupported field path.');
  if (t.path.length > 2) throw new Error('Only object fields and data/style keys are supported.');
  if (t.path.length && (['data', 'style'].includes(t.path[0]) ? t.path.length !== 2 : t.path.length !== 1)) throw new Error('Overlapping parent/child field paths are not supported.');
  if (t.path[0] === 'style' && ['width', 'height'].includes(t.path[1])) throw new Error('Resize using width and height fields.');
}
function validateCell(c: Cell) {
  if (!c || typeof c.exists !== 'boolean' || (c.exists && !Object.hasOwn(c, 'value')) ||
      (c.index !== undefined && (!Number.isSafeInteger(c.index) || c.index < 0))) throw new Error('Invalid field value.');
}
function validateProposal(p: Proposal) {
  validateTarget(p.target); validateCell(p.after);
  if (!Number.isSafeInteger(p.expected) || p.expected < 0 || !Number.isSafeInteger(p.incarnation) || p.incarnation < 0) throw new Error('Invalid change revision.');
}
function references(s: Snapshot, t: Target): boolean {
  return t.kind === 'node' && (s.board.nodes.some(n => n.parentId === t.id) || s.board.edges.some(e => e.source === t.id || e.target === t.id));
}
export function commit(s: Snapshot, actor: Actor, proposals: Proposal[], options: { id: string; kind?: Entry['kind']; taskId?: string }): { state: Snapshot; entry: Entry } {
  if (!actor || typeof actor.id !== 'string' || typeof actor.name !== 'string' || !['human', 'agent'].includes(actor.kind) || !options.id) throw new Error('Invalid attribution.');
  if (s.history.some(e => e.id === options.id)) throw new Error('Duplicate command identity.');
  if (proposals.length > 100) throw new Error('Change batch is too large.');
  proposals.forEach(validateProposal);
  const next = copy(s);
  const entry: Entry = { id: options.id, revision: ++next.revision, kind: options.kind ?? 'edit', actor: copy(actor), timestamp: new Date().toISOString(), changes: [], conflicts: [], ...(options.taskId ? { taskId: options.taskId } : {}) };
  for (const p of proposals) {
    const actual = versionAt(next, p.target), current = read(next, p.target);
    let reason = actual !== p.expected ? 'The field changed after this work was prepared.' :
      incarnationAt(next, p.target) !== p.incarnation ? 'The object was deleted or recreated.' :
      !p.target.path.length && p.after.exists && current.exists ? 'Replacing an existing object is not supported.' :
      !p.target.path.length && !p.after.exists && references(next, p.target) ? 'Later objects still reference this object.' : '';
    if (!reason) {
      const candidate = copy(next);
      try {
        if (!p.target.path.length && p.after.exists && (p.after.value as any)?.id !== p.target.id) throw new Error('Object identity must match its change target.');
        write(candidate, p.target, p.after, entry.revision);
        parseBoard(JSON.stringify(candidate.board));
        entry.changes.push({ ...copy(p), before: current, beforeVersion: actual, writtenAt: entry.revision });
        next.board = candidate.board; next.versions = candidate.versions; next.incarnations = candidate.incarnations;
      } catch (error) { reason = error instanceof Error ? error.message : 'Invalid board change.'; }
    }
    if (reason) entry.conflicts.push({ id: `${entry.id}:${entry.conflicts.length}`, target: copy(p.target), reason, expected: p.expected, actual, current, proposed: copy(p.after), ...(options.taskId ? { taskId: options.taskId } : {}) });
  }
  next.history.push(entry);
  return { state: next, entry };
}

const agent: Actor = { id: 'synthetic-agent', name: 'Test agent', kind: 'agent' };
export function startTask(s: Snapshot, taskId: string, commandId: string, requestedBy: Actor): Snapshot {
  if (s.tasks.some(t => t.id === taskId)) throw new Error('Task already exists.');
  const generated: BoardNode = { id: `${taskId}-result`, type: 'note', position: { x: 35, y: 550 }, style: { width: 290, height: 160 }, data: { title: 'Agent result', text: 'Agent-created result: preserve meaning, not pixels.' }, provenance: { actorId: agent.id, taskId } };
  const { state } = commit(s, agent, [
    propose(s, field('note-question', 'data', 'text'), { exists: true, value: 'Agent: preserve structured objects.' }),
    propose(s, field('shape-answer', 'data', 'text'), { exists: true, value: 'Agent: field revisions protect human work.' }),
    propose(s, field(generated.id), { exists: true, value: generated })
  ], { id: commandId, kind: 'task', taskId });
  state.tasks.push({ id: taskId, actor: agent, requestedBy: copy(requestedBy), label: 'Preserve board meaning', status: 'running', pending: [
    propose(state, field('note-question', 'data', 'text'), { exists: true, value: 'Delayed agent: replace the earlier note.' }),
    propose(state, field('shape-answer', 'data', 'title'), { exists: true, value: 'Verified approach' })
  ] });
  return state;
}
export function releaseTask(s: Snapshot, taskId: string, commandId: string): Snapshot {
  const task = s.tasks.find(t => t.id === taskId);
  if (!task || task.status !== 'running') throw new Error('No delayed changes are waiting for this task.');
  const { state } = commit(s, task.actor, task.pending, { id: commandId, kind: 'release', taskId });
  const nextTask = state.tasks.find(t => t.id === taskId)!; nextTask.pending = []; nextTask.status = 'complete';
  return state;
}
export function undoTask(s: Snapshot, taskId: string, actor: Actor, commandId: string): Snapshot {
  const task = s.tasks.find(t => t.id === taskId);
  if (!task) throw new Error('Unknown task.');
  // A repeated undo is harmless; it must never retry unresolved reversals.
  if (task.undoEntry) return copy(s);
  let next = copy(s);
  const all = s.history.filter(e => e.taskId === taskId && ['task', 'release'].includes(e.kind))
    .flatMap(e => e.changes).reverse();
  const logical = new Map<string, number>();
  const aggregate: Entry = { id: commandId, revision: s.revision + 1, kind: 'undo', actor: copy(actor), taskId, timestamp: new Date().toISOString(), changes: [], conflicts: [] };
  for (const original of all) {
    const t = original.target, k = key(t);
    let safe = (logical.get(k) ?? versionAt(s, t)) === original.writtenAt;
    if (t.path.length) safe &&= incarnationAt(s, t) === original.incarnation;
    if (!t.path.length && !original.before.exists) {
      // Own later writes may have advanced the entity clock. Any write by
      // somebody else retains the object, including equal-value/ABA writes.
      safe = !s.history.some(e => e.revision > original.writtenAt && e.taskId !== taskId &&
        e.changes.some(c => entityKey(c.target) === entityKey(t)));
    }
    const inverse = propose(next, t, original.before);
    if (!safe || (!t.path.length && !original.before.exists && references(next, t))) {
      aggregate.conflicts.push({ id: `${commandId}:${aggregate.conflicts.length}`, target: copy(t), reason: !safe ? 'Later work is retained; this task change could not be undone.' : 'Later objects still reference this object.', expected: original.writtenAt, actual: versionAt(next, t), current: read(next, t), proposed: copy(original.before), taskId });
      continue;
    }
    const before = read(next, t), beforeVersion = versionAt(next, t);
    const candidate = copy(next);
    try {
      write(candidate, t, original.before, aggregate.revision); parseBoard(JSON.stringify(candidate.board));
      aggregate.changes.push({ ...inverse, before, beforeVersion, writtenAt: aggregate.revision });
      next = candidate; logical.set(k, original.beforeVersion);
    } catch (error) {
      aggregate.conflicts.push({ id: `${commandId}:${aggregate.conflicts.length}`, target: copy(t), reason: String(error), expected: original.writtenAt, actual: beforeVersion, current: before, proposed: copy(original.before), taskId });
    }
  }
  next.revision = aggregate.revision; next.history.push(aggregate);
  const nextTask = next.tasks.find(t => t.id === taskId)!;
  nextTask.pending = []; nextTask.status = aggregate.conflicts.length ? 'partial' : 'undone'; nextTask.undoEntry = commandId;
  return next;
}

export function serializeSnapshot(s: Snapshot) { return JSON.stringify(s, null, 2) + '\n'; }
export function previewBoard(s: Snapshot, proposals: Proposal[]): Board {
  const projected = copy(s);
  for (const p of proposals) write(projected, p.target, p.after, projected.revision);
  return projected.board;
}
export function parseSnapshot(source: string): Snapshot {
  const s = JSON.parse(source) as Snapshot;
  if (!s || s.format !== 'frames-collaboration-proof' || s.version !== 1 || !Array.isArray(s.history) || !Array.isArray(s.tasks) || !Number.isSafeInteger(s.revision) || s.revision < 0) throw new Error('Unsupported or invalid collaboration document.');
  parseBoard(JSON.stringify(s.board)); parseBoard(JSON.stringify(s.baseBoard));
  const replay = fresh(s.baseBoard), ids = new Set<string>();
  for (const entry of s.history) {
    if (!entry || entry.revision !== replay.revision + 1 || typeof entry.id !== 'string' || ids.has(entry.id) || !['edit', 'task', 'release', 'undo'].includes(entry.kind) || !entry.actor || typeof entry.actor.id !== 'string' || typeof entry.actor.name !== 'string' || !['human', 'agent'].includes(entry.actor.kind) || !Array.isArray(entry.changes) || !Array.isArray(entry.conflicts) || typeof entry.timestamp !== 'string') throw new Error('Invalid attributed history.');
    ids.add(entry.id);
    for (const c of entry.changes) {
      validateProposal(c); validateCell(c.before);
      if (c.writtenAt !== entry.revision || c.beforeVersion !== versionAt(replay, c.target) || !equal(c.before, read(replay, c.target))) throw new Error('History does not match its recorded before values.');
      write(replay, c.target, c.after, entry.revision);
    }
    for (const c of entry.conflicts) { validateTarget(c.target); validateCell(c.current); validateCell(c.proposed); if (typeof c.reason !== 'string' || typeof c.id !== 'string') throw new Error('Invalid conflict history.'); }
    parseBoard(JSON.stringify(replay.board)); replay.revision = entry.revision;
  }
  if (s.revision !== replay.revision || !equal(s.board, replay.board) || !equal(s.versions, replay.versions) || !equal(s.incarnations, replay.incarnations)) throw new Error('Saved board and revision clocks do not match history.');
  const tasks = new Set<string>();
  for (const task of s.tasks) {
    if (!task || typeof task.id !== 'string' || tasks.has(task.id) || typeof task.label !== 'string' || !task.actor || task.actor.kind !== 'agent' || !task.requestedBy || typeof task.requestedBy.id !== 'string' || !['running', 'complete', 'undone', 'partial'].includes(task.status) || !Array.isArray(task.pending) || !s.history.some(e => e.taskId === task.id && e.kind === 'task')) throw new Error('Invalid task history.');
    task.pending.forEach(validateProposal); tasks.add(task.id);
    if (task.undoEntry && !s.history.some(e => e.id === task.undoEntry && e.kind === 'undo' && e.taskId === task.id)) throw new Error('Invalid task undo history.');
  }
  if (s.history.some(e => e.taskId && !tasks.has(e.taskId))) throw new Error('History refers to a missing task.');
  return s;
}
