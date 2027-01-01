import { withIcon, withName } from './participants.ts';
import {
  assertNever, assetPath, BOARD_DISCUSSION_ORIGIN, clone, CONNECTION_FIELDS, fieldsOf, GEOMETRY_KEYS,
  messageContext, messageTarget, OPTIONAL_STYLE_FIELDS, PAINT_FIELDS,
  REACTION_EMOJIS, setConnectionLocal, setLocal, setReaction, titleVersion, valueAt, versionOf,
} from './board-model.ts';
import type { Asset, Board, BoardObject, Command, CommandType, Connection, Discussion, Message, NewMessage, ReactionEmoji } from './board.ts';

/** Whether two saved values hold the same data. */
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const nobody: ReadonlySet<string> = new Set();
function reactors(message: Message | undefined, emoji: ReactionEmoji): ReadonlySet<string> {
  const reaction = message?.reactions?.find(item => item.emoji === emoji);
  return reaction ? new Set(reaction.participantIds) : nobody;
}

// Only semantic fields cross this boundary; measurements/selection/React Flow
// internals cannot become persistent document state.
/** Every command type, and whether `diff` can emit it; a new type must be placed here deliberately. */
export const DIFF_EMITS = {
  'set-title': true, create: true, set: true, delete: true, order: true, asset: true, connect: true, 'set-connection': true, disconnect: true,
  discuss: true, reply: true, react: true, archive: true, 'delete-discussion': true, 'create-folder': true, 'rename-folder': true, 'delete-folder': true, 'move-discussion': true, rename: true, icon: true,
} as const satisfies Record<CommandType, boolean>;
export function diff(base: Board, local: Board): Command[] {
  const commands: Command[] = [], ids = new Set(local.objects.map(o => o.id)), links = new Set(local.connections.map(c => c.id));
  if (base.title !== local.title) commands.push({ type: 'set-title', title: local.title, expected: titleVersion(base) });
  for (const actor of Object.values(local.participants)) {
    if (actor.name && base.participants[actor.id]?.name !== actor.name) commands.push({ type: 'rename', participantId: actor.id, name: actor.name });
    if (actor.icon !== undefined && base.participants[actor.id]?.icon !== actor.icon) commands.push({ type: 'icon', participantId: actor.id, icon: actor.icon, ifFree: true });
  }
  for (const [assetId, asset] of Object.entries(local.assets)) {
    if (!Object.hasOwn(base.assets, assetId)) commands.push({ type: 'asset', asset: { id: asset.id, mediaType: asset.mediaType, size: asset.size, name: asset.name } });
  }
  for (const connection of base.connections) {
    if (!links.has(connection.id)) commands.push({ type: 'disconnect', connectionId: connection.id, expected: connection.revision, incarnation: connection.incarnation });
  }
  for (const object of base.objects) {
    if (!ids.has(object.id)) commands.push({ type: 'delete', objectId: object.id, expected: object.revision, incarnation: object.incarnation });
  }
  const savedObjects = new Map(base.objects.map(o => [o.id, o]));
  for (const object of local.objects) {
    const previous = savedObjects.get(object.id);
    if (previous === object) continue;
    if (!previous) commands.push({ type: 'create', object: clone(object) });
    else {
      for (const field of fieldsOf(object.type)) {
        const before = valueAt(previous, field), after = valueAt(object, field);
        if (!equal(before, after)) {
          let value = after;
          if (field === 'geometry') {
            value = Object.fromEntries(GEOMETRY_KEYS.map(k => [k, object.geometry[k]]));
          } else if (field === 'style') {
            const keys = [...PAINT_FIELDS, ...OPTIONAL_STYLE_FIELDS.filter(k => Object.hasOwn(object.style, k) && !equal(previous.style[k], object.style[k]))];
            value = Object.fromEntries(keys.map(k => [k, object.style[k]]));
          }
          commands.push({ type: 'set', objectId: object.id, field, value, expected: versionOf(previous, field), incarnation: previous.incarnation });
        }
      }
    }
  }
  const savedConnections = new Map(base.connections.map(c => [c.id, c]));
  for (const connection of local.connections) {
    const previous = savedConnections.get(connection.id);
    if (previous === connection) continue;
    if (!previous) { commands.push({ type: 'connect', connection: clone(connection) }); continue; }
    for (const field of CONNECTION_FIELDS) {
      if (equal(previous[field], connection[field])) continue;
      const after = connection[field] as Record<string, unknown>;
      const value = field === 'label' ? connection.label : Object.fromEntries((field === 'ends' ? ['source', 'target'] : ['stroke', 'arrow']).map(k => [k, clone(after[k])]));
      commands.push({ type: 'set-connection', connectionId: connection.id, field, value, expected: previous.versions[field], incarnation: previous.incarnation });
    }
  }
  const natural = base.order.filter(v => ids.has(v)).concat(local.objects.filter(o => !savedObjects.has(o.id)).map(o => o.id));
  if (!equal(natural, local.order)) commands.push({ type: 'order', order: clone(local.order), expected: base.orderRevision });
  // Start discussions while their objects still exist, before removal or after creation in the same draft.
  const draft = (m: Message): NewMessage => ({ id: m.id, text: m.text, mentions: clone(m.mentions), ...messageContext(m) });
  const early: Command[] = [], reactions: Command[] = [], moves: Command[] = [];
  const folders = new Set(local.folders.map(f => f.id));
  for (const discussion of local.discussions) {
    const objectId = discussion.origin.objectId;
    const previous = base.discussions.find(d => objectId === null ? d.origin.objectId === null : d.id === discussion.id);
    if (objectId !== null && !previous && !savedObjects.has(objectId) && !ids.has(objectId)) continue;
    const known = new Map(previous?.messages.map(m => [m.id, m]));
    const added = discussion.messages.filter(m => !known.has(m.id));
    for (const message of discussion.messages) {
      const old = known.get(message.id);
      for (const emoji of REACTION_EMOJIS) {
        const before = reactors(old, emoji), after = reactors(message, emoji);
        for (const participantId of before) {
          if (!after.has(participantId)) reactions.push({ type: 'react', messageId: message.id, emoji, participantId, active: false });
        }
        for (const participantId of after) {
          if (!before.has(participantId)) reactions.push({ type: 'react', messageId: message.id, emoji, participantId, active: true });
        }
      }
    }
    if (objectId === null) {
      for (const message of added) early.push({ type: 'discuss', discussion: { id: discussion.id, objectId, message: draft(message) } });
      continue;
    }
    // A folder deleted in this draft frees its conversations when it is saved, so they need no move of their own.
    const placed = previous?.folderId !== undefined && !folders.has(previous.folderId) && discussion.folderId === undefined ? previous.folderId : undefined;
    if (placed === undefined && (previous?.folderId ?? undefined) !== discussion.folderId && (discussion.folderId === undefined || folders.has(discussion.folderId))) {
      moves.push({ type: 'move-discussion', discussionId: discussion.id, folderId: discussion.folderId ?? null });
    }
    if (previous && !previous.archived !== !discussion.archived) reactions.push({ type: 'archive', discussionId: discussion.id, archived: !!discussion.archived });
    const target = previous || savedObjects.has(objectId) ? early : commands;
    if (!previous && added.length) target.push({ type: 'discuss', discussion: { id: discussion.id, objectId, message: draft(added.shift()!) } });
    for (const message of added) target.push({ type: 'reply', discussionId: discussion.id, message: draft(message) });
  }
  const firstChange = commands.findIndex(c => c.type !== 'asset');
  commands.splice(firstChange < 0 ? commands.length : firstChange, 0, ...early);
  const kept = new Set(local.discussions.map(d => d.id));
  const deleted: Command[] = base.discussions.filter(d => d.origin.objectId !== null && !kept.has(d.id)).map(d => ({ type: 'delete-discussion', discussionId: d.id }));
  const baseFolders = new Map(base.folders.map(f => [f.id, f]));
  const made: Command[] = local.folders.filter(f => !baseFolders.has(f.id)).map(f => ({ type: 'create-folder', folder: { id: f.id, name: f.name } }));
  const renamed: Command[] = local.folders.filter(f => baseFolders.has(f.id) && baseFolders.get(f.id)!.name !== f.name).map(f => ({ type: 'rename-folder', folderId: f.id, name: f.name }));
  const removed: Command[] = base.folders.filter(f => !folders.has(f.id)).map(f => ({ type: 'delete-folder', folderId: f.id }));
  return [...commands, ...made, ...renamed, ...reactions, ...moves, ...deleted, ...removed];
}

/** The author of a message this browser has not saved yet: the host stamps the real one on save. */
export const PENDING_AUTHOR = '';
export const pendingMessage = (message: NewMessage, now = new Date().toISOString()): Message =>
  ({ id: message.id, text: message.text, mentions: clone(message.mentions ?? []), ...messageContext(message), authorId: PENDING_AUTHOR, createdAt: now });

const withoutFolder = ({ folderId: _, ...discussion }: Discussion): Discussion => discussion;

/** The draft on top of the board. Objects, connectors and history entries it leaves alone are the board's own, so nobody may change them in place. */
export function overlay(board: Board, commands: Command[]): Board {
  const { objects, connections, history, ...rest } = board;
  const local: Board = { ...clone(rest), objects: [...objects], connections: [...connections], history };
  for (const c of commands) {
    if (c.type === 'create') { local.objects.push(clone(c.object) as BoardObject); local.order.push(c.object.id); }
    else if (c.type === 'delete') {
      const removed = local.objects.find(o => o.id === c.objectId);
      local.objects = local.objects.filter(o => o.id !== c.objectId).map(o => removed && o.parent === removed.id
        ? { ...o, parent: removed.parent ?? null, geometry: { ...o.geometry, x: o.geometry.x + removed.geometry.x, y: o.geometry.y + removed.geometry.y } }
        : o);
      local.order = local.order.filter(id => id !== c.objectId);
      local.connections = local.connections.filter(connection => connection.ends.source.objectId !== c.objectId && connection.ends.target.objectId !== c.objectId);
    }
    else if (c.type === 'set-title') local.title = c.title;
    else if (c.type === 'order') local.order = clone(c.order);
    else if (c.type === 'asset') local.assets[c.asset.id] ??= { ...clone(c.asset), path: assetPath(c.asset), provenance: { createdBy: board.ownerId, createdAt: board.updatedAt } } as Asset;
    else if (c.type === 'connect') local.connections.push(clone(c.connection) as Connection);
    else if (c.type === 'disconnect') local.connections = local.connections.filter(x => x.id !== c.connectionId);
    else if (c.type === 'set-connection') local.connections = local.connections.map(x => x.id === c.connectionId ? setConnectionLocal(x, c.field, c.value) : x);
    else if (c.type === 'discuss') {
      const { objectId, id } = c.discussion;
      const message = pendingMessage(c.discussion.message);
      const existing = objectId === null && local.discussions.find(d => d.origin.objectId === null);
      if (existing) {
        existing.messages.push(message);
      } else {
        const object = local.objects.find(o => o.id === objectId);
        const origin: Discussion['origin'] = objectId === null ? BOARD_DISCUSSION_ORIGIN
          : { objectId, incarnation: object?.incarnation ?? 0, type: object?.type ?? 'object' };
        local.discussions.push({ id, origin, createdBy: PENDING_AUTHOR, createdAt: message.createdAt, messages: [message] });
      }
    } else if (c.type === 'rename') local.participants = withName(local.participants, c.participantId, c.name);
    else if (c.type === 'icon') local.participants = withIcon(local.participants, c.participantId, c.icon);
    else if (c.type === 'react') {
      const target = messageTarget(local, c.messageId);
      if (target) setReaction(target.message, c);
    }
    else if (c.type === 'archive') local.discussions = local.discussions.map(d => {
      if (d.id !== c.discussionId) return d;
      const { archived: _, ...rest } = d;
      return c.archived ? { ...rest, archived: d.archived ?? { by: PENDING_AUTHOR, at: new Date().toISOString() } } : rest;
    });
    else if (c.type === 'create-folder') local.folders.push({ id: c.folder.id, name: c.folder.name, createdBy: PENDING_AUTHOR, createdAt: new Date().toISOString() });
    else if (c.type === 'rename-folder') local.folders = local.folders.map(f => f.id === c.folderId ? { ...f, name: c.name } : f);
    else if (c.type === 'delete-folder') {
      local.folders = local.folders.filter(f => f.id !== c.folderId);
      local.discussions = local.discussions.map(d => d.folderId === c.folderId ? withoutFolder(d) : d);
    } else if (c.type === 'move-discussion') local.discussions = local.discussions.map(d => d.id !== c.discussionId ? d : c.folderId === null ? withoutFolder(d) : { ...d, folderId: c.folderId });
    else if (c.type === 'delete-discussion') local.discussions = local.discussions.filter(d => d.id !== c.discussionId);
    else if (c.type === 'reply') local.discussions = local.discussions.map(d => d.id === c.discussionId ? { ...d, messages: [...d.messages, pendingMessage(c.message)] } : d);
    else if (c.type === 'set') local.objects = local.objects.map(o => o.id === c.objectId ? setLocal(o, c.field, c.value) : o);
    else assertNever(c);
  }
  return local;
}
