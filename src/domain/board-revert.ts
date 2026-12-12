import {
  assertNever, BoardError, clone, CONNECTION_FIELDS, fieldsOf, inContent, titleVersion, valueAt, versionOf,
  type Board, type BoardObject, type ChangeRequest, type Connection, type Effect, type HistoryEntry,
} from './board-model.ts';
import { parseBoard, serializeBoard } from './board-file.ts';

/** Reverse a committed change only when intervening edits have been undone. */
export function revertIfRequested(board: Board, request: ChangeRequest, actorId: string, now: string): Board | undefined {
  const revert = request.revert;
  if (revert === undefined) return;
  if (request.commands.length || (request.expectedRevision ?? revert) !== board.revision || !Number.isInteger(revert) || revert < 1 || revert > board.revision) throw new BoardError('The board changed since this action. Undo is unavailable.', 409);
  const original = board.history[revert - 1], pending: HistoryEntry[] = [];
  for (const entry of board.history.slice(revert)) {
    if (entry.conflicts?.length && !entry.effects.length) continue;
    if (entry.actorId !== actorId) throw new BoardError('The board changed since this action. Undo is unavailable.', 409);
    if (pending.length && entry.reverts === pending.at(-1)!.revision) pending.pop(); else pending.push(entry);
  }
  if (pending.length) throw new BoardError('The board changed since this action. Undo is unavailable.', 409);
  if (!original || original.actorId !== actorId || original.effects.some(e => !['title', 'object', 'field', 'order', 'connection', 'connection-field', 'asset'].includes(e.target)))
    throw new BoardError('This action cannot be undone.', 409);
  const next = clone(board), revision = board.revision + 1;
  const effects: Effect[] = [];
  for (const effect of [...original.effects].reverse()) {
    if (effect.target === 'asset') continue; // Assets may be shared and remain registered.
    const reversed = { ...clone(effect), before: clone(effect.after), after: clone(effect.before), beforeVersion: revision - 1 };
    if (reversed.target === 'field') delete reversed.reviewText;
    if (effect.target === 'title') {
      reversed.before = { exists: true, value: next.title }; reversed.beforeVersion = titleVersion(next);
      next.title = effect.before.value as string;
    } else if (effect.target === 'order') {
      reversed.before = { exists: true, value: clone(next.order) }; reversed.beforeVersion = next.orderRevision;
      next.order = clone(effect.before.value as string[]); next.orderRevision = revision;
    } else if (effect.target === 'object') {
      const key = effect.objectId, current = next.objects.find(o => o.id === key);
      reversed.before = current ? { exists: true, value: clone(current) } : { exists: false };
      reversed.beforeVersion = current?.revision ?? next.tombstones[key] ?? 0;
      next.objects = next.objects.filter(o => o.id !== key);
      if (effect.before.exists) {
        const restored = clone(effect.before.value as BoardObject);
        restored.revision = revision;
        restored.versions = { ...restored.versions, ...Object.fromEntries(fieldsOf(restored.type).map(field => [field, revision])) } as BoardObject['versions'];
        restored.provenance = { ...restored.provenance, updatedBy: actorId, updatedAt: now };
        next.objects.push(restored); delete next.tombstones[key]; reversed.after = { exists: true, value: clone(restored) };
      } else next.tombstones[key] = revision;
    } else if (effect.target === 'connection') {
      const key = effect.connectionId, current = next.connections.find(c => c.id === key);
      reversed.before = current ? { exists: true, value: clone(current) } : { exists: false };
      reversed.beforeVersion = current?.revision ?? next.tombstones[key] ?? 0;
      next.connections = next.connections.filter(c => c.id !== key);
      if (effect.before.exists) {
        const restored = clone(effect.before.value as Connection);
        restored.revision = revision;
        restored.versions = { ...restored.versions, ...Object.fromEntries(CONNECTION_FIELDS.map(field => [field, revision])) } as Connection['versions'];
        restored.provenance = { ...restored.provenance, updatedBy: actorId, updatedAt: now };
        next.connections.push(restored); delete next.tombstones[key]; reversed.after = { exists: true, value: clone(restored) };
      } else next.tombstones[key] = revision;
    } else if (effect.target === 'field') {
      const object = next.objects.find(o => o.id === effect.objectId);
      if (!object) throw new BoardError('The object is no longer available.', 409);
      const field = effect.field, value = clone(effect.before.value);
      reversed.before = { exists: true, value: clone(valueAt(object, field)) }; reversed.beforeVersion = versionOf(object, field);
      if (inContent(field)) object.content = { ...object.content, [field]: value };
      else if (field === 'parent') object.parent = value as string | null;
      else Object.assign(object, { [field]: value });
      object.revision = revision; object.versions = { ...object.versions, [field]: revision };
      object.provenance = { ...object.provenance, updatedBy: actorId, updatedAt: now };
    } else if (effect.target === 'connection-field') {
      const connection = next.connections.find(c => c.id === effect.connectionId);
      if (!connection) throw new BoardError('The connector is no longer available.', 409);
      const field = effect.field;
      reversed.before = { exists: true, value: clone(connection[field]) }; reversed.beforeVersion = connection.versions[field];
      Object.assign(connection, { [field]: clone(effect.before.value) });
      connection.revision = revision; connection.versions = { ...connection.versions, [field]: revision };
      connection.provenance = { ...connection.provenance, updatedBy: actorId, updatedAt: now };
    } else if (effect.target === 'discussion' || effect.target === 'message' || effect.target === 'reaction' || effect.target === 'participant') {
      // Conversations and participant details are not undone by reverting a change.
    } else assertNever(effect);
    effects.push(reversed);
  }
  next.revision = revision; next.updatedAt = now;
  next.history.push({ id: request.id, revision, actorId, timestamp: now, kind: 'change', effects, reverts: original.revision });
  return parseBoard(serializeBoard(next));
}
