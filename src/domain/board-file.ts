import { isId as id } from './validation.ts';
import { isLinkPreview } from './link.ts';
import { iconAssetId, iconAssetProblem } from './participant-icons.ts';
import { checkSavedResolution } from './agent-review.ts';
import {
  ASSET_ID_PATTERN, BoardError, clone, CONNECTION_FIELDS, CONTAINER_TYPES, EFFECT_TARGETS, HTML_TYPE, isImageType,
  MARKDOWN_TYPE, MAX_FOLDERS, OBJECT_FIELDS,
  type Actor, type Board, type BoardObject, type EffectTarget, type HistoryEntry,
} from './board-model.ts';
import { boardVersion, compactOrderHistory, isPlaces } from './stacking-history.ts';
import {
  date, documentMessage, fullAsset, fullConnection, fullDiscussion, fullFolder, fullObject, parentMessage, reactionEmoji, record,
  revision,
} from './board-validation.ts';

export function createBoard(title: string, actor: Actor, now = new Date().toISOString(), boardId: string = crypto.randomUUID()): Board {
  return { format: 'frames-board', version: 1, id: boardId, title, revision: 0, orderRevision: 0, createdAt: now, updatedAt: now,
    ownerId: actor.id, participants: { [actor.id]: clone(actor) }, objects: [], order: [], connections: [], assets: {}, discussions: [], folders: [], tombstones: {}, history: [], extensions: {} };
}
export const serializeBoard = (b: Board) => JSON.stringify(b, null, 2) + '\n';

/** Makes a board read only, down to every record, so boards can share them. What is already frozen is not walked again. */
export function freezeBoard(board: Board): Board {
  const freeze = (value: unknown) => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const key in value) freeze((value as Record<string, unknown>)[key]);
  };
  freeze(board);
  return board;
}

/** A file name without any host folder, e.g. `folder/a.png` becomes `a.png`. */
export const portableName = (name: string) => name.split(/[\\/]/).pop()!;
const imageMessage = 'An image must use an image registered on this board.';
export const MAX_DOCUMENT_IMAGES = 500;
const registered = (board: Pick<Board, 'assets'>, assetId: unknown, accepts: (mediaType: string) => boolean) => {
  const asset = typeof assetId === 'string' && Object.hasOwn(board.assets, assetId) ? board.assets[assetId] : undefined;
  return asset !== undefined && accepts(asset.mediaType);
};
/** Why an image or document does not use files registered on `board`, or undefined when it does or holds no files. */
export function unregisteredFile(board: Pick<Board, 'assets'>, o: Pick<BoardObject, 'type' | 'content'>): string | undefined {
  if (o.type === 'image' && !registered(board, o.content.assetId, isImageType)) return imageMessage;
  if (o.type === 'link') {
    const preview = isLinkPreview(o.content.preview) ? o.content.preview : undefined;
    return [preview?.image, preview?.icon].every(id => id === undefined || registered(board, id, isImageType)) ? undefined : imageMessage;
  }
  if (o.type !== 'document') return;
  const images = o.content.images;
  // An HTML document may omit the map; it names the pictures its markup shows like a Markdown document does.
  const html = registered(board, o.content.assetId, t => t === HTML_TYPE);
  if (html && images === undefined) return;
  if (!(html || registered(board, o.content.assetId, t => t === MARKDOWN_TYPE)) || !record(images) || Object.keys(images).length > MAX_DOCUMENT_IMAGES ||
    Object.entries(images).some(([path, assetId]) => path.length > 1000 || !registered(board, assetId, isImageType))) return documentMessage;
}
const unregisteredFiles = (board: Board) => board.objects.map(o => unregisteredFile(board, o)).find(Boolean);

/** The missing, non-container or cyclic parent of the first misplaced object. */
function invalidParent(board: Board): string | undefined {
  const byId = new Map(board.objects.map(o => [o.id, o]));
  for (const object of board.objects) {
    const seen = new Set([object.id]);
    for (let parent = object.parent; parent; parent = byId.get(parent)!.parent) {
      const container = byId.get(parent);
      if (!container || !CONTAINER_TYPES.includes(container.type) || seen.has(parent)) return parent;
      seen.add(parent);
    }
  }
}

function danglingConnection(board: Board): string | undefined {
  const ids = new Set(board.objects.map(o => o.id));
  return board.connections.find(c => !ids.has(c.ends.source.objectId) || !ids.has(c.ends.target.objectId))?.id;
}

export function checkChangedBoard(next: Board): void {
  const misplaced = invalidParent(next);
  if (misplaced) throw new BoardError(parentMessage, 400, misplaced);
  const unregistered = unregisteredFiles(next);
  if (unregistered) throw new BoardError(unregistered);
  const dangling = danglingConnection(next);
  if (dangling) throw new BoardError('Connectors must join two objects on this board. Remove a connector before removing its object.', 400, dangling);
}

/** The identities each kind of history effect must carry. */
const EFFECT_IDS: Record<EffectTarget, readonly ('objectId' | 'connectionId' | 'discussionId' | 'folderId' | 'messageId' | 'participantId')[]> = {
  title: [], order: [], 'order-change': [], asset: [], object: ['objectId'], field: ['objectId'], connection: ['connectionId'], 'connection-field': ['connectionId'],
  folder: ['folderId'], discussion: ['discussionId'], message: ['discussionId', 'messageId'], reaction: ['discussionId', 'messageId', 'participantId'], participant: ['participantId'],
};
function isEffectTarget(value: unknown): value is EffectTarget {
  return EFFECT_TARGETS.some(target => target === value);
}
/** Validate raw history before consumers narrow on its target. Unfamiliar fields stay on the saved record. */
function checkSavedEffect(effect: unknown, board: Board, entryRevision: number, actorKind: Actor['kind']): void {
  if (!record(effect) || !isEffectTarget(effect['target'])) throw new BoardError('Invalid structured history change.');
  const fields: readonly unknown[] = effect['target'] === 'connection-field' ? CONNECTION_FIELDS : OBJECT_FIELDS;
  if (EFFECT_IDS[effect['target']].some(key => !id(effect[key])) ||
      ((effect['target'] === 'participant' || effect['target'] === 'reaction') && !board.participants[effect['participantId']]) ||
      (effect['target'] === 'reaction' && !reactionEmoji(effect['emoji'])) ||
      (effect['target'] === 'asset' && (typeof effect['assetId'] !== 'string' || !ASSET_ID_PATTERN.test(effect['assetId']))) ||
      !record(effect['before']) || typeof effect['before']['exists'] !== 'boolean' || (effect['before']['exists'] && !Object.hasOwn(effect['before'], 'value')) ||
      !record(effect['after']) || typeof effect['after']['exists'] !== 'boolean' || (effect['after']['exists'] && !Object.hasOwn(effect['after'], 'value')) ||
      (effect['target'] === 'order-change' && !(isPlaces(effect['before']['value']) && isPlaces(effect['after']['value']))) ||
      !revision(effect['beforeVersion']) || effect['beforeVersion'] > entryRevision ||
      ((effect['target'] === 'field' || effect['target'] === 'connection-field') &&
        (!fields.includes(effect['field']) || !revision(effect['incarnation'])))) {
    throw new BoardError('Invalid structured history change.');
  }
  if (effect['reviewText'] !== undefined && (effect['reviewText'] !== true || actorKind !== 'agent' ||
      effect['target'] !== 'field' || effect['field'] !== 'text' || !revision(effect['incarnation']) ||
      typeof effect['before']['value'] !== 'string' || typeof effect['after']['value'] !== 'string' || effect['before']['value'] === effect['after']['value'])) {
    throw new BoardError('Invalid agent text review.');
  }
}

/** Read an extensible saved document through the closed, known board interface.
 * Keep unfamiliar data on the original records so editing and saving do not discard newer fields.
 */
export function parseBoard(source: string): Board {
  const board = checkBoard(JSON.parse(source));
  // Only here, on records just read: elsewhere the earlier entries are shared with another board.
  compactOrderHistory(board);
  board.version = boardVersion(board);
  return board;
}
/** `b` as a board, once every part of it is found valid. */
export function checkBoard(b: unknown): Board {
  if (!record(b) || b['format'] !== 'frames-board' || (b['version'] !== 1 && b['version'] !== 2)) throw new BoardError('Unsupported board format or version. Use a compatible FRAMES version.');
  if (!id(b['id']) || typeof b['title'] !== 'string' || !revision(b['revision']) || !revision(b['orderRevision']) || b['orderRevision'] > b['revision'] || !date(b['createdAt']) || !date(b['updatedAt']) || !id(b['ownerId']) || !record(b['participants']) || !record(b['assets']) || !record(b['extensions']) || !record(b['tombstones']) || !Array.isArray(b['connections']) || !Array.isArray(b['objects']) || !Array.isArray(b['order']) || !Array.isArray(b['history'])) throw new BoardError('The saved board has an invalid document structure.');
  // Boards saved before discussions existed have none.
  if (b['discussions'] === undefined) b['discussions'] = [];
  // Likewise for folders.
  if (b['folders'] === undefined) b['folders'] = [];
  if (!Array.isArray(b['discussions']) || !Array.isArray(b['folders'])) throw new BoardError('The saved board has an invalid document structure.');
  const board = b as Board;
  checkRecords(board);
  const receipts = new Set<string>();
  for (const [index, entry] of board.history.entries()) checkSavedEntry(board, entry, index, receipts);
  if (board.history.length !== board.revision) throw new BoardError('Board revision does not match its history.');
  return board;
}

/**
 * Checks everything on a board but its history. A record in `checked` was already checked as it is and stays valid, since
 * revisions only grow and participants are never removed: a change passes the records it left alone, after `checkChangedBoard`
 * has checked how records refer to each other.
 */
export function checkRecords(board: Board, checked?: ReadonlySet<unknown>): void {
  for (const [actorId, actor] of Object.entries(board.participants)) {
    if (!id(actorId) || !record(actor) || actor.id !== actorId || typeof actor.name !== 'string' || !actor.name || !['human', 'agent'].includes(actor.kind) || (actor.icon !== undefined && typeof actor.icon !== 'string')) throw new BoardError('Invalid participant attribution.');
  }
  if (!Object.hasOwn(board.participants, board.ownerId)) throw new BoardError('The board owner is missing.');
  const ids = new Set<string>();
  for (const object of board.objects) {
    if ((!checked?.has(object) && !fullObject(object, board)) || ids.has(object.id)) throw new BoardError('Invalid or duplicate board object.');
    ids.add(object.id);
  }
  for (const connection of board.connections) {
    if ((!checked?.has(connection) && !fullConnection(connection, board)) || ids.has(connection.id)) throw new BoardError('Invalid or duplicate connector.');
    ids.add(connection.id);
  }
  if (!checked && danglingConnection(board)) throw new BoardError('A connector must join two objects on this board.');
  for (const folder of board.folders) {
    if ((!checked?.has(folder) && !fullFolder(folder, board)) || ids.has(folder.id) || board.folders.length > MAX_FOLDERS) throw new BoardError('Invalid or duplicate folder.');
    ids.add(folder.id);
  }
  let hasBoardDiscussion = false;
  for (const discussion of board.discussions) {
    if ((!checked?.has(discussion) && !fullDiscussion(discussion, board)) || ids.has(discussion.id) || (discussion.origin.objectId === null && hasBoardDiscussion)) {
      throw new BoardError('Invalid or duplicate discussion.');
    }
    if (discussion.origin.objectId === null) hasBoardDiscussion = true;
    if (discussion.folderId !== undefined && !board.folders.some(f => f.id === discussion.folderId)) throw new BoardError('A conversation sits in a folder that is not on this board.');
    ids.add(discussion.id);
    for (const message of discussion.messages) { if (ids.has(message.id)) throw new BoardError('Invalid or duplicate discussion.'); ids.add(message.id); }
  }
  if (!checked && invalidParent(board)) throw new BoardError(parentMessage);
  for (const [key, asset] of Object.entries(board.assets)) if (!checked?.has(asset) && !fullAsset(key, asset, board)) throw new BoardError('Invalid file asset reference.');
  for (const actor of Object.values(board.participants)) {
    const assetId = iconAssetId(actor.icon);
    if (!assetId) continue;
    const problem = iconAssetProblem(board.assets[assetId]);
    if (problem) throw new BoardError(problem);
  }
  const unregistered = checked ? undefined : unregisteredFiles(board);
  if (unregistered) throw new BoardError(unregistered);
  const objectIds = new Set(board.objects.map(o => o.id));
  if (board.order.length !== objectIds.size || new Set(board.order).size !== objectIds.size || board.order.some(v => !objectIds.has(v))) throw new BoardError('Object stacking order does not match the board.');
  for (const [objectId, removedAt] of Object.entries(board.tombstones)) {
    if (!id(objectId) || !revision(removedAt) || removedAt > board.revision || ids.has(objectId)) throw new BoardError('Invalid removed-object identity.');
  }
}

/** Checks the entry a change just added. `applyRequest` has already looked for its receipt among the earlier ones. */
export function checkAddedEntry(board: Board): void {
  const index = board.history.length - 1;
  checkSavedEntry(board, board.history[index]!, index, new Set());
  if (board.history.length !== board.revision) throw new BoardError('Board revision does not match its history.');
}

function checkSavedEntry(board: Board, entry: HistoryEntry, index: number, receipts: Set<string>): void {
  const actor = record(entry) && id(entry.actorId) ? board.participants[entry.actorId] : undefined;
  if (!record(entry) || !id(entry.id) || receipts.has(entry.id) || entry.revision !== index + 1 || entry.kind !== 'change' || !id(entry.actorId) || !actor || !date(entry.timestamp) || !Array.isArray(entry.effects)) throw new BoardError('Invalid attributed board history.');
  receipts.add(entry.id);
  if (entry.basedOn !== undefined && (!revision(entry.basedOn) || entry.basedOn >= entry.revision ||
      actor.kind !== 'agent' || !record(entry.agentReceipt) ||
      typeof entry.agentReceipt.fingerprint !== 'string' || !record(entry.agentReceipt.result))) throw new BoardError('Invalid agent history receipt.');
  if (entry.conflicts !== undefined && (!revision(entry.basedOn) || !Array.isArray(entry.conflicts) ||
      !entry.conflicts.length || !entry.conflicts.every(conflict => record(conflict) && id(conflict.id) &&
        typeof conflict.field === 'string' && conflict.basedOn === entry.basedOn &&
        revision(conflict.changedAt) && conflict.changedAt < entry.revision &&
        ['changed', 'removed', 'incarnation'].includes(conflict.reason) &&
        Object.hasOwn(conflict, 'current') && Object.hasOwn(conflict, 'proposed') &&
        (conflict.expected === undefined || revision(conflict.expected)) &&
        (conflict.requiresBatch === undefined || conflict.requiresBatch === true)))) throw new BoardError('Invalid agent history conflict.');
  checkSavedResolution(board, entry);
  for (const effect of entry.effects) checkSavedEffect(effect, board, entry.revision, actor.kind);
}
