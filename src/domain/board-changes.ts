import { isId as id } from './validation.ts';
import { isTaken } from './participant-icons.ts';
import { checkResolution, needsTextReview } from './agent-review.ts';
import {
  assetPath, BOARD_DISCUSSION_ORIGIN, BoardError, clone, CONNECTION_FIELDS, fieldsOf, hasReaction,
  matchingAsset, messageContext, messageTarget, nextObjectNumber, setConnectionLocal, setLocal, setReaction, titleVersion,
  valueAt, versionOf,
  type AgentChange, type Asset, type Board, type BoardObject, type ChangeRequest, type Connection, type Discussion,
  type Folder, type HistoryEntry, type Message, type NewMessage,
} from './board-model.ts';
import { aboutCommand, checkCommands, record } from './board-validation.ts';
import { checkAddedEntry, checkChangedBoard, checkRecords, portableName } from './board-file.ts';
import { revertIfRequested } from './board-revert.ts';
import { ORDER_CHANGE_VERSION, orderChange } from './stacking-history.ts';

export type CreatedMessage = { discussionId: string; message: Message };
export type ChangeResult = { board: Board; createdMessages: CreatedMessage[] };

/** Report newly saved messages; replaying a receipt creates none. */
export function applyRequestWithResult(...args: Parameters<typeof applyRequest>): ChangeResult {
  const board = applyRequest(...args);
  const createdMessages: CreatedMessage[] = [];
  if (board.revision === args[0].revision) return { board, createdMessages };
  // A new revision always has an entry. A new discussion starts with exactly one message.
  for (const effect of board.history.at(-1)!.effects) {
    let messageId: string;
    if (effect.target === 'message') messageId = effect.messageId;
    else if (effect.target === 'discussion' && !effect.before.exists) messageId = (effect.after.value as Discussion).messages[0]!.id;
    else continue;
    const message = board.discussions.find(d => d.id === effect.discussionId)?.messages.find(m => m.id === messageId);
    if (message) createdMessages.push({ discussionId: effect.discussionId, message: clone(message) });
  }
  return { board, createdMessages };
}

export function applyRequest(board: Board, request: ChangeRequest, actorId: string, now = new Date().toISOString(), agentChange?: AgentChange): Board {
  if (!record(request) || !id(request.id) || !Array.isArray(request.commands) || (request.commands.length === 0 && request.revert === undefined && request.resolve === undefined && !agentChange?.conflicts?.length) || request.commands.length > 500 || !board.participants[actorId]) throw new BoardError('Invalid board change request.');
  const receipt = board.history.find(e => e.id === request.id);
  if (receipt) {
    if (receipt.actorId !== actorId) throw new BoardError('This save belongs to a different participant.', 409);
    return board;
  }
  const reverted = revertIfRequested(board, request, actorId, now);
  // Undo only adds an entry: the earlier ones stay the records they were.
  if (reverted) return { ...reverted, history: [...board.history, reverted.history.at(-1)!] };
  if (request.resolve !== undefined) checkResolution(board, request, actorId);
  checkCommands(board, request.commands, actorId);

  // Only the lists are copied. Their records are shared with `board`, so a command replaces a record and never writes to one.
  const next: Board = { ...board, participants: { ...board.participants }, objects: [...board.objects], connections: [...board.connections],
    assets: { ...board.assets }, discussions: [...board.discussions], folders: [...board.folders], tombstones: { ...board.tombstones } };
  const revision = board.revision + 1;
  const entry: HistoryEntry = { id: request.id, revision, actorId, timestamp: now, kind: 'change', effects: [], ...agentChange, ...(request.resolve ? { resolution: clone(request.resolve) } : {}), ...(id(request.taskId) && board.participants[actorId].kind === 'agent' ? { taskId: request.taskId } : {}) };
  function order(order: string[]) {
    entry.effects.push(orderChange(next.order, order, next.orderRevision));
    next.order = clone(order); next.orderRevision = revision; next.version = ORDER_CHANGE_VERSION;
  }
  const created = (v: Record<string, unknown>, fields: readonly string[]) => ({
    versions: { ...(record(v['versions']) ? clone(v['versions']) : {}), ...Object.fromEntries(fields.map(f => [f, revision])) },
    provenance: { ...(record(v['provenance']) ? clone(v['provenance']) : {}), createdBy: actorId, createdAt: now, updatedBy: actorId, updatedAt: now }
  });
  const stamp = (message: NewMessage): Message => ({
    id: message.id, text: message.text, mentions: [...(message.mentions ?? [])], ...messageContext(message),
    ...(message.suggestions ? { suggestions: [...message.suggestions] } : {}), authorId: actorId, createdAt: now,
  });
  /** Puts `changed` where the record `old` was. */
  function replace<T>(records: T[], old: T, changed: T): T {
    records[records.indexOf(old)] = changed;
    return changed;
  }
  /** Takes a conversation out of its folder and records the move. */
  function leaveFolder(old: Discussion) {
    const before = summary(old), { folderId: _, ...rest } = old, discussion = replace(next.discussions, old, rest);
    entry.effects.push({ target: 'discussion', discussionId: discussion.id, before: { exists: true, value: before }, after: { exists: true, value: summary(discussion) }, beforeVersion: 0 });
  }
  let current: unknown, lastNumber: number | undefined;
  try {
    for (const command of request.commands) {
      current = command;
      if (command.type === 'create') {
        const fields = fieldsOf(command.object.type);
        // Reads the whole history once; the object just numbered holds the highest number for the next one.
        lastNumber = lastNumber === undefined ? nextObjectNumber(next) : lastNumber + 1;
        const object = { ...clone(command.object), nameNumber: lastNumber, incarnation: revision, revision, ...created(command.object, fields) } as BoardObject;
        entry.effects.push({ target: 'object', objectId: object.id, before: { exists: false }, after: { exists: true, value: clone(object) }, beforeVersion: 0 });
        next.objects.push(object); order([...next.order, object.id]);
      } else if (command.type === 'asset') {
        if (matchingAsset(next.assets, command.asset, 409)) continue;
        const { path: _, ...rest } = clone(command.asset);
        const asset: Asset = { ...rest, name: portableName(command.asset.name), path: assetPath(command.asset),
          provenance: { ...(record(rest.provenance) ? rest.provenance : {}), createdBy: actorId, createdAt: now } };
        entry.effects.push({ target: 'asset', assetId: asset.id, before: { exists: false }, after: { exists: true, value: clone(asset) }, beforeVersion: 0 });
        next.assets[asset.id] = asset;
      } else if (command.type === 'connect') {
        const connection = { ...clone(command.connection), incarnation: revision, revision, ...created(command.connection, CONNECTION_FIELDS) } as Connection;
        entry.effects.push({ target: 'connection', connectionId: connection.id, before: { exists: false }, after: { exists: true, value: clone(connection) }, beforeVersion: 0 });
        next.connections.push(connection);
      } else if (command.type === 'discuss' || command.type === 'reply') {
        const discussion = next.discussions.find(d => command.type === 'reply'
          ? d.id === command.discussionId
          : command.discussion.objectId === null && d.origin.objectId === null);
        const message = stamp(command.type === 'reply' ? command.message : command.discussion.message);
        if (message.replyTo !== undefined && !discussion?.messages.some(m => m.id === message.replyTo)) {
          throw new BoardError('A reply must reference an earlier message in this discussion.');
        }
        if (!discussion) {
          if (command.type === 'reply') throw new BoardError('This discussion is not on this board.');
          const objectId = command.discussion.objectId;
          const object = next.objects.find(o => o.id === objectId);
          if (objectId !== null && !object) throw new BoardError('A discussion must start from an object on this board.');
          const origin: Discussion['origin'] = object
            ? { objectId: object.id, incarnation: object.incarnation, type: object.type }
            : BOARD_DISCUSSION_ORIGIN;
          const started: Discussion = { id: command.discussion.id, origin, createdBy: actorId, createdAt: now, messages: [message] };
          entry.effects.push({ target: 'discussion', discussionId: started.id, before: { exists: false }, after: { exists: true, value: clone(started) }, beforeVersion: 0 });
          next.discussions.push(started);
          continue;
        }
        entry.effects.push({ target: 'message', discussionId: discussion.id, messageId: message.id, before: { exists: false }, after: { exists: true, value: clone(message) }, beforeVersion: 0 });
        replace(next.discussions, discussion, { ...discussion, messages: [...discussion.messages, message] });
      } else if (command.type === 'react') {
        const target = messageTarget(next, command.messageId);
        if (!target) throw new BoardError('This message is not on this board.');
        const before = hasReaction(target.message, command.emoji, actorId);
        if (before === command.active) continue;
        const message = clone(target.message);
        setReaction(message, command);
        replace(next.discussions, target.discussion, { ...target.discussion, messages: target.discussion.messages.map(m => m === target.message ? message : m) });
        entry.effects.push({ target: 'reaction', discussionId: target.discussion.id, messageId: target.message.id,
          participantId: actorId, emoji: command.emoji, before: before ? { exists: true, value: true } : { exists: false },
          after: command.active ? { exists: true, value: true } : { exists: false }, beforeVersion: 0 });
      } else if (command.type === 'archive') {
        // Validation requires an existing discussion and rejects duplicate operations on it.
        const index = next.discussions.findIndex(d => d.id === command.discussionId), discussion = next.discussions[index]!;
        if (!discussion.archived === !command.archived) continue;
        const { archived: _, ...rest } = discussion;
        const updated: Discussion = command.archived ? { ...rest, archived: { by: actorId, at: now } } : rest;
        entry.effects.push({ target: 'discussion', discussionId: discussion.id, before: { exists: true, value: summary(discussion) }, after: { exists: true, value: summary(updated) }, beforeVersion: 0 });
        next.discussions[index] = updated;
      } else if (command.type === 'delete-discussion') {
        // Validation requires an existing discussion and rejects duplicate operations on it.
        const index = next.discussions.findIndex(d => d.id === command.discussionId), discussion = next.discussions[index]!;
        entry.effects.push({ target: 'discussion', discussionId: discussion.id, before: { exists: true, value: summary(discussion) }, after: { exists: false }, beforeVersion: 0 });
        next.discussions.splice(index, 1);
        // Its identities stay taken, as for removed objects.
        for (const key of [discussion.id, ...discussion.messages.map(m => m.id)]) next.tombstones[key] = revision;
      } else if (command.type === 'create-folder') {
        const folder: Folder = { id: command.folder.id, name: command.folder.name, createdBy: actorId, createdAt: now };
        entry.effects.push({ target: 'folder', folderId: folder.id, before: { exists: false }, after: { exists: true, value: clone(folder) }, beforeVersion: 0 });
        next.folders.push(folder);
      } else if (command.type === 'rename-folder') {
        // Validation requires this folder. The last name saved wins; a name has no clock, as no one edits it for long.
        const folder = next.folders.find(f => f.id === command.folderId)!;
        entry.effects.push({ target: 'folder', folderId: folder.id, before: { exists: true, value: clone(folder) }, after: { exists: true, value: { ...clone(folder), name: command.name } }, beforeVersion: 0 });
        replace(next.folders, folder, { ...folder, name: command.name });
      } else if (command.type === 'delete-folder') {
        // The conversations come out of the folder first, so no one is left pointing at a folder that is gone.
        for (const discussion of [...next.discussions]) if (discussion.folderId === command.folderId) leaveFolder(discussion);
        const index = next.folders.findIndex(f => f.id === command.folderId), folder = next.folders[index]!;
        entry.effects.push({ target: 'folder', folderId: folder.id, before: { exists: true, value: clone(folder) }, after: { exists: false }, beforeVersion: 0 });
        next.folders.splice(index, 1); next.tombstones[folder.id] = revision;
      } else if (command.type === 'move-discussion') {
        // Validation requires an object conversation and, to go in, an existing folder.
        const old = next.discussions.find(d => d.id === command.discussionId)!;
        if ((old.folderId ?? null) === command.folderId) continue;
        if (command.folderId === null) { leaveFolder(old); continue; }
        const before = summary(old), discussion = replace(next.discussions, old, { ...old, folderId: command.folderId });
        entry.effects.push({ target: 'discussion', discussionId: discussion.id, before: { exists: true, value: before }, after: { exists: true, value: summary(discussion) }, beforeVersion: 0 });
      } else if (command.type === 'set-title') {
        entry.effects.push({ target: 'title', before: { exists: true, value: next.title }, after: { exists: true, value: command.title }, beforeVersion: titleVersion(board) });
        next.title = command.title;
      } else if (command.type === 'rename') {
        // applyRequest requires this participant; commands never remove participants.
        const actor = next.participants[actorId]!;
        entry.effects.push({ target: 'participant', participantId: actorId, before: { exists: true, value: actor.name }, after: { exists: true, value: command.name }, beforeVersion: 0 });
        next.participants[actorId] = { ...actor, name: command.name };
      } else if (command.type === 'icon') {
        // Only an `ifFree` icon gets here taken: the participant keeps the one they hold.
        if (isTaken(next.participants, command.icon, actorId)) continue;
        // applyRequest requires this participant; commands never remove participants.
        const actor = next.participants[actorId]!;
        entry.effects.push({ target: 'participant', participantId: actorId, field: 'icon', before: actor.icon === undefined ? { exists: false } : { exists: true, value: actor.icon }, after: { exists: true, value: command.icon }, beforeVersion: 0 });
        next.participants[actorId] = { ...actor, icon: command.icon };
      } else if (command.type === 'order') order(command.order);
      else if (command.type === 'set-connection' || command.type === 'disconnect') {
        const index = next.connections.findIndex(c => c.id === command.connectionId), connection = next.connections[index];
        if (!connection) throw new BoardError('A connector is edited after removal in the same change.');
        if (command.type === 'disconnect') {
          entry.effects.push({ target: 'connection', connectionId: connection.id, before: { exists: true, value: clone(connection) }, after: { exists: false }, beforeVersion: connection.revision, incarnation: connection.incarnation });
          next.connections.splice(index, 1); next.tombstones[connection.id] = revision;
        } else {
          const updated = setConnectionLocal(connection, command.field, command.value);
          entry.effects.push({ target: 'connection-field', connectionId: connection.id, field: command.field, before: { exists: true, value: clone(connection[command.field]) }, after: { exists: true, value: clone(updated[command.field]) }, beforeVersion: connection.versions[command.field], incarnation: connection.incarnation });
          updated.revision = revision; updated.versions = { ...connection.versions, [command.field]: revision };
          updated.provenance = { ...connection.provenance, updatedBy: actorId, updatedAt: now }; next.connections[index] = updated;
        }
      } else {
        command satisfies Extract<ChangeRequest['commands'][number], { type: 'set' | 'delete' }>;
        const index = next.objects.findIndex(o => o.id === command.objectId), object = next.objects[index];
        if (!object) throw new BoardError('An object is edited after removal in the same change.');
        if (command.type === 'delete') {
          entry.effects.push({ target: 'object', objectId: object.id, before: { exists: true, value: clone(object) }, after: { exists: false }, beforeVersion: object.revision, incarnation: object.incarnation });
          next.objects.splice(index, 1); next.tombstones[object.id] = revision; order(next.order.filter(v => v !== object.id));
        } else {
          const updated = setLocal(object, command.field, command.value);
          const reviewText = needsTextReview(board, actorId, object, updated, command.field);
          entry.effects.push({ target: 'field', objectId: object.id, field: command.field, before: { exists: true, value: clone(valueAt(object, command.field)) }, after: { exists: true, value: clone(valueAt(updated, command.field)) }, beforeVersion: versionOf(object, command.field), incarnation: object.incarnation, ...(reviewText ? { reviewText: true } : {}) });
          updated.revision = revision; updated.versions = { ...object.versions, [command.field]: revision };
          updated.provenance = { ...object.provenance, updatedBy: actorId, updatedAt: now }; next.objects[index] = updated;
        }
      }
    }
  } catch (error) { throw aboutCommand(error, current); }
  checkChangedBoard(next);
  next.revision = revision; next.updatedAt = now;
  return withSavedRecords(board, next, entry);
}

/**
 * `next` as it would read back from its file, with `entry` added to the history. Only the records `board` does not have are
 * read back and checked: the rest were checked when they were saved or opened, and nothing changes them after that.
 */
function withSavedRecords(board: Board, next: Board, entry: HistoryEntry): Board {
  const checked = new Set<unknown>([...board.objects, ...board.connections, ...board.discussions, ...board.folders, ...Object.values(board.assets)]);
  const saved = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const kept = <T,>(record: T): T => checked.has(record) ? record : saved(record);
  next.participants = saved(next.participants);
  next.objects = next.objects.map(kept); next.connections = next.connections.map(kept);
  next.discussions = next.discussions.map(kept); next.folders = next.folders.map(kept);
  next.assets = Object.fromEntries(Object.entries(next.assets).map(([key, asset]) => [key, kept(asset)]));
  next.history = [...board.history, saved(entry)];
  checkRecords(next, checked);
  checkAddedEntry(next);
  return next;
}

/** A discussion without its messages, which history already holds one by one. */
function summary({ messages, ...discussion }: Discussion) { return { ...clone(discussion), messages: messages.length }; }
