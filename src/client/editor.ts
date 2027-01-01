import { editTable, readTable, writeTable, type TableEdit } from './table';
import { nameProblem, withIcon, withName } from '../domain/participants';
import { DEFAULT_FOLDER_NAME, OBJECT_SIZE_LIMITS, assetPath, PENDING_AUTHOR, pendingMessage, BOARD_DISCUSSION_ORIGIN, BoardError, canvasGeometry, clone, diff, DOCUMENT_CONFLICT, equal, matchingAsset, overlay, setConnectionLocal, setLocal, subtree, containersBehind, versionOf, type Area, type Asset, type Board, type BoardObject, type ChangeRequest, type Command, type Connection, type ConnectionField, type Effect, type Field, type Geometry, type Handle, type NewAsset, type ReactionEmoji } from '../domain/board';
import type { LinkPreview, LinkPreviewResult } from '../domain/link';
import { iconProblem } from '../domain/participant-icons';
import { bounds } from '../domain/board-region';
import { historyMark } from '../domain/board-update';
import { readBoardAnswer } from './board-answers';
import { pasteClip, type Clip } from './clipboard';
import { decide, type ReviewKey } from '../domain/agent-review';
import { mentionsIn } from '../domain/participants';
import { heldOf, inConflict, initialSync, isBusy, isQuiet, rejectedStatuses, transition, type Sync, type SyncEvent } from './editor-sync';

import { createObject, CONNECTOR_STYLE, type ObjectOptions } from '../domain/object-defaults';

/** The board's assets with `added` registered, keeping any already on it. */
function registered(board: Board, added: NewAsset[]): Record<string, Asset> {
  const assets = { ...board.assets }, now = new Date().toISOString();
  for (const asset of added) if (!matchingAsset(assets, asset)) assets[asset.id] = { ...asset, path: assetPath(asset), provenance: { createdBy: board.ownerId, createdAt: now } };
  return assets;
}
const linkFiles = (preview: LinkPreviewResult) => [preview.image, preview.icon].filter((file): file is NewAsset => file !== undefined);
/** The preview as a link card keeps it: pictures are named by their file. */
const savedPreview = ({ status, site, description, image, icon, channel, durationSeconds }: LinkPreviewResult): LinkPreview =>
  ({ status, site, ...(description && { description }), ...(image && { image: image.id }), ...(icon && { icon: icon.id }),
    ...(channel && { channel }), ...(durationSeconds && { durationSeconds }) });
const imageIds = (images: Record<string, NewAsset>) => Object.fromEntries(Object.entries(images).map(([path, asset]) => [path, asset.id]));
export function newObject(board: Board, id: string, type: BoardObject['type'], input: ObjectOptions, parent: string | null = input.parent ?? null): BoardObject {
  const now = new Date().toISOString();
  const object = createObject(id, type, { ...input, parent });
  return { ...object, incarnation: 0, revision: 0, versions: { text: 0, geometry: 0, style: 0 },
    provenance: { createdBy: board.ownerId, createdAt: now, updatedBy: board.ownerId, updatedAt: now } };
}

export type EditorState = { board: Board; status: 'saved' | 'unsaved' | 'saving' | 'error'; connected: boolean; error: string; conflict: boolean };
type DocumentDraftStatus = 'editing' | 'unsaved' | 'saving' | 'error';
/** Saves a request and answers with the whole board; `held` is the saved board this browser already has. */
export type Transport = (request: ChangeRequest, held: Board) => Promise<Board>;
const retryMessage = 'The board could not be saved. Retry to save your changes.';

/** Objects a draft command needs to still exist: a connector's ends, or an object's new container. */
function references(command: Command): unknown[] {
  if (command.type === 'connect') return [command.connection.ends.source.objectId, command.connection.ends.target.objectId];
  if (command.type === 'set-connection' && command.field === 'ends') return Object.values(command.value as Record<string, { objectId?: unknown }>).map(end => end?.objectId);
  if (command.type === 'create') return [command.object.parent];
  if (command.type === 'set' && command.field === 'parent') return [command.value];
  if (command.type === 'discuss') return [command.discussion.objectId];
  return [];
}
function conflictsWithEffect(command: Command, effect: Effect): boolean {
  if (command.type === 'set-title') return effect.target === 'title';
  if (command.type === 'order') return effect.target === 'order' || effect.target === 'order-change';
  // The host deduplicates identical bytes when both registrations use the same media type.
  if (command.type === 'asset') return effect.target === 'asset' && effect.assetId === command.asset.id &&
    (!effect.after.exists || (effect.after.value as Partial<Asset> | undefined)?.mediaType !== command.asset.mediaType);
  if (effect.target === 'object' && !effect.after.exists && references(command).includes(effect.objectId)) return true;
  // Posts append, reactions and names change only the saving participant's state, and the last archive, delete, folder name or move of a conversation wins.
  if (command.type === 'discuss' || command.type === 'reply' || command.type === 'react' || command.type === 'rename' || command.type === 'icon' ||
    command.type === 'archive' || command.type === 'delete-discussion' || command.type === 'create-folder' || command.type === 'rename-folder' ||
    command.type === 'delete-folder' || command.type === 'move-discussion') return false;
  if (command.type === 'connect' || command.type === 'set-connection' || command.type === 'disconnect') {
    const id = command.type === 'connect' ? command.connection.id : command.connectionId;
    if ((effect.target !== 'connection' && effect.target !== 'connection-field') || effect.connectionId !== id) return false;
    return command.type !== 'set-connection' || effect.target === 'connection' || effect.field === command.field;
  }
  const id = command.type === 'create' ? command.object.id : command.objectId;
  if ((effect.target !== 'object' && effect.target !== 'field') || effect.objectId !== id) return false;
  return command.type !== 'set' || effect.target === 'object' || effect.field === command.field;
}

function hasNewerChanges(commands: Command[], confirmed: Board, revision: number, ownReceipt?: string): boolean {
  return commands.length > 0 && confirmed.history.slice(revision).some(entry =>
    entry.id !== ownReceipt && entry.effects.some(effect => commands.some(command => conflictsWithEffect(command, effect))));
}

/** `after` with the items `before` already holds put back, so what did not change keeps its identity and nothing redraws it. */
function keepUnchanged<T extends { id: string; revision: number }>(before: T[], after: T[]): T[] {
  const known = new Map(before.map(item => [item.id, item]));
  return after.map(item => {
    const old = known.get(item.id);
    return old?.revision === item.revision && equal(old, item) ? old : item;
  });
}

export class Editor {
  /** The board as saved. It and the board shown share every object the draft leaves alone, so objects are replaced, never changed in place. */
  private base: Board;
  private undoRevisions: number[] = [];
  private redoRevisions: number[] = [];
  private sync: Sync = initialSync;
  private state: EditorState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Settles when the save or join in flight does; what is in flight is `sync`. */
  private running: Promise<void> | undefined;
  private gestures = 0;
  private documentDrafts = new Map<string, DocumentDraftStatus>();
  private savedDocumentVersions = new Map<string, number>();
  private transport: Transport;
  constructor(board: Board, transport: Transport = async (request, held) => {
    const signal = AbortSignal.timeout(10000);
    const response = await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': board.id, 'X-Frames-History': encodeURIComponent(historyMark(held)) }, body: JSON.stringify(request), signal });
    if (!response.ok) {
      let message = rejectedStatuses.has(response.status) ? 'The host rejected this change. Correct it and save again.' : retryMessage;
      try {
        const body = await response.json();
        if (typeof body?.error === 'string' && body.error) message = body.error;
      } catch { /* The HTTP status still determines whether the change was rejected. */ }
      throw new BoardError(message, response.status);
    }
    try {
      return await readBoardAnswer(response, held, signal);
    } catch (cause) {
      throw new Error('The host returned an invalid save confirmation. Retry to confirm your changes.', { cause });
    }
  }) {
    this.base = clone(board); this.state = { board: this.base, status: 'saved', connected: true, error: '', conflict: false }; this.transport = transport;
  }
  getSnapshot = () => this.state;
  /** The board as the host last confirmed it, without this browser's draft. */
  get confirmed(): Board { return this.base; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private dispatch(event: SyncEvent) { this.sync = transition(this.sync, event); }
  private get held() { return heldOf(this.sync); }
  private publish(state: EditorState) { this.state = { ...state, conflict: inConflict(this.sync) }; for (const listener of this.listeners) listener(); }
  /** Takes a board the host confirmed as the saved one and returns it with `draft` on top. */
  private adopt(board: Board, draft: Command[]): Board {
    this.base = { ...board, objects: keepUnchanged(this.base.objects, board.objects), connections: keepUnchanged(this.base.connections, board.connections) };
    return draft.length ? overlay(this.base, draft) : this.base;
  }
  private changed(board: Board, delay?: number) {
    this.dispatch({ type: 'edited' });
    const error = this.held || inConflict(this.sync) ? this.state.error : '';
    const status = isBusy(this.sync) ? 'saving' : error ? 'error' : diff(this.base, board).length ? 'unsaved' : 'saved';
    this.publish({ ...this.state, board, status, error });
    this.schedule(delay);
  }
  private schedule(delay = 500) {
    clearTimeout(this.timer);
    if (this.state.connected && !this.gestures && !inConflict(this.sync) && (!this.state.error || this.held)) {
      this.timer = setTimeout(() => { void this.save(); }, delay);
    }
  }
  beginGesture() { this.gestures++; clearTimeout(this.timer); }
  endGesture() { this.gestures = Math.max(0, this.gestures - 1); this.schedule(); }
  update(id: string, field: Field, value: unknown) {
    this.changed({ ...this.state.board, objects: this.state.board.objects.map(o => o.id === id ? setLocal(o, field, value) : o) });
  }
  /** Adds an object in front, or at `index` in the back-to-front order. */
  add(object: BoardObject, index = this.state.board.order.length) {
    const order = [...this.state.board.order]; order.splice(index, 0, object.id);
    this.changed({ ...this.state.board, objects: [...this.state.board.objects, object], order });
  }
  /** Removes an object together with its contents and every connector attached to them. */
  remove(id: string) {
    const board = this.state.board, gone = new Set(subtree(board, id));
    this.changed({ ...board, objects: board.objects.filter(o => !gone.has(o.id)), order: board.order.filter(v => !gone.has(v)),
      connections: board.connections.filter(c => !gone.has(c.ends.source.objectId) && !gone.has(c.ends.target.objectId)) });
  }
  /** Canvas position of an object, adding the positions of the containers it sits in. */
  absolute(id: string): Geometry { return canvasGeometry(this.state.board, id); }
  /** Moves an object into a container (or onto the canvas with `null`) without moving it on screen. */
  reparent(id: string, parent: string | null) {
    const board = this.state.board, object = board.objects.find(o => o.id === id);
    if (!object || (object.parent ?? null) === parent || (parent && subtree(board, id).includes(parent))) return;
    const own = this.absolute(id), origin = parent ? this.absolute(parent) : { x: 0, y: 0 };
    let order = board.order;
    if (parent && order.indexOf(id) < order.indexOf(parent)) {
      const moving = new Set(subtree(board, id)); order = [...order.filter(v => !moving.has(v)), ...order.filter(v => moving.has(v))];
    }
    this.changed({ ...board, order, objects: board.objects.map(o => o.id === id ? { ...o, parent, geometry: { ...o.geometry, x: own.x - origin.x, y: own.y - origin.y } } : o) });
  }
  /** After a drag, an object belongs to the innermost section under its center, or stays in its group while inside it. */
  settle(ids: string[]) {
    const current = this.getSnapshot().board, depth = (o: BoardObject) => { let d = 0; for (let p = o.parent; p; p = current.objects.find(x => x.id === p)?.parent) d++; return d; };
    for (const id of ids) {
      const moving = current.objects.find(o => o.id === id); if (!moving) continue;
      const g = this.absolute(id), c = { x: g.x + g.width / 2, y: g.y + g.height / 2 }, inside = new Set(subtree(current, id));
      const target = current.objects.filter(o => !inside.has(o.id) && (o.type === 'section' || o.id === moving.parent)).filter(o => {
        const a = this.absolute(o.id); return c.x >= a.x && c.x <= a.x + a.width && c.y >= a.y && c.y <= a.y + a.height;
      }).sort((p, q) => depth(q) - depth(p))[0];
      this.reparent(id, target?.id ?? null);
    }
  }
  /** Inserts or deletes table rows and columns; the table grows or shrinks with them so its cells keep their size. */
  editCells(id: string, edit: TableEdit) {
    const o = this.state.board.objects.find(o => o.id === id);
    if (!o) return;
    const cells = readTable(o.content.text), next = editTable(cells, edit), { width, height } = OBJECT_SIZE_LIMITS;
    const clamp = (v: number, limit: { min: number; max: number }) => Math.min(limit.max, Math.max(limit.min, Math.round(v)));
    this.update(o.id, 'text', writeTable(next));
    this.update(o.id, 'geometry', { width: clamp(o.geometry.width * (next[0]?.length ?? 1) / (cells[0]?.length ?? 1), width), height: clamp(o.geometry.height * next.length / cells.length, height) });
  }
  /** Wraps objects that share a container in a new group or section placed behind them. Returns its ID. */
  group(ids: string[], type: 'group' | 'section' = 'group'): string | undefined {
    const board = this.state.board, members = board.objects.filter(o => ids.includes(o.id));
    const parent = members[0]?.parent ?? null;
    if (!members.length || members.some(o => (o.parent ?? null) !== parent)) return undefined;
    const box = bounds(members), padding = 24, top = type === 'section' ? 56 : padding, id = crypto.randomUUID();
    const geometry = { x: box.x - padding, y: box.y - top, width: box.width + padding * 2, height: box.height + padding + top, rotation: 0 };
    const container = newObject(board, id, type, geometry, parent);
    const first = Math.min(...members.map(o => board.order.indexOf(o.id))), order = [...board.order];
    order.splice(first, 0, id);
    this.changed({ ...board, order, objects: [...board.objects.map(o => ids.includes(o.id) ? { ...o, parent: id, geometry: { ...o.geometry, x: o.geometry.x - geometry.x, y: o.geometry.y - geometry.y } } : o), container] });
    return id;
  }
  /** Removes a group and leaves its contents where they are. */
  ungroup(id: string) {
    const board = this.state.board, container = board.objects.find(o => o.id === id);
    if (!container || container.type !== 'group') return;
    const { x, y } = container.geometry, parent = container.parent ?? null;
    this.changed({ ...board, order: board.order.filter(v => v !== id), connections: board.connections.filter(c => c.ends.source.objectId !== id && c.ends.target.objectId !== id),
      objects: board.objects.filter(o => o.id !== id).map(o => o.parent === id ? { ...o, parent, geometry: { ...o.geometry, x: o.geometry.x + x, y: o.geometry.y + y } } : o) });
  }
  connect(source: string, target: string, sourceHandle: Handle = 'right', targetHandle: Handle = 'left'): string {
    const id = crypto.randomUUID(), now = new Date().toISOString(), board = this.state.board;
    const connection: Connection = { id, ends: { source: { objectId: source, handle: sourceHandle }, target: { objectId: target, handle: targetHandle } }, label: '', style: { ...CONNECTOR_STYLE },
      incarnation: 0, revision: 0, versions: { ends: 0, label: 0, style: 0 }, provenance: { createdBy: board.ownerId, createdAt: now, updatedBy: board.ownerId, updatedAt: now } };
    this.changed({ ...board, connections: [...board.connections, connection] });
    return id;
  }
  disconnect(id: string) {
    this.changed({ ...this.state.board, connections: this.state.board.connections.filter(c => c.id !== id) });
  }
  updateConnection(id: string, field: ConnectionField, value: unknown) {
    this.changed({ ...this.state.board, connections: this.state.board.connections.map(c => c.id === id ? setConnectionLocal(c, field, value) : c) });
  }
  /** Adds an image object for an uploaded asset, registering the asset in the same save. */
  addImage(asset: NewAsset, geometry: Pick<Geometry, 'x' | 'y' | 'width' | 'height'>): string {
    const board = this.state.board, id = crypto.randomUUID();
    const image = newObject(board, id, 'image', { ...geometry, rotation: 0 }, null);
    image.content = { text: asset.name, assetId: asset.id };
    this.changed({ ...board, assets: registered(board, [asset]), objects: [...board.objects, image], order: [...board.order, id] });
    return id;
  }
  /** Adds a link card for `address` with the preview the host fetched, registering the preview pictures in the same save. */
  addLink(address: string, preview: LinkPreviewResult, geometry: Pick<Geometry, 'x' | 'y'>): string {
    const board = this.state.board, id = crypto.randomUUID();
    const card = newObject(board, id, 'link', { ...geometry, url: address, rotation: 0 }, null);
    card.content = { text: preview.text, url: address, preview: savedPreview(preview) };
    this.changed({ ...board, assets: registered(board, linkFiles(preview)), objects: [...board.objects, card], order: [...board.order, id] }, 0);
    return id;
  }
  /** Replaces a link card's title and preview with a newer fetch. */
  refreshLink(id: string, preview: LinkPreviewResult) {
    const board = this.state.board;
    if (!board.objects.some(o => o.id === id)) return;
    this.changed({ ...board, assets: registered(board, linkFiles(preview)),
      objects: board.objects.map(o => o.id === id ? setLocal(setLocal(o, 'text', preview.text), 'preview', savedPreview(preview)) : o) }, 0);
  }
  /** Registers a document's source and any named Markdown images in the same save. */
  addDocument(source: NewAsset, images: Record<string, NewAsset>, geometry: Pick<Geometry, 'x' | 'y' | 'width' | 'height'>): string {
    const board = this.state.board, id = crypto.randomUUID();
    const created = newObject(board, id, 'document', { ...geometry, rotation: 0 }, null);
    created.content = { text: source.name, assetId: source.id, images: imageIds(images) };
    this.changed({ ...board, assets: registered(board, [source, ...Object.values(images)]), objects: [...board.objects, created], order: [...board.order, id] });
    return id;
  }
  /** Shows `images` in a Markdown document at the paths it names them by, registering their files in the same save. */
  attachImages(id: string, images: Record<string, NewAsset>) {
    const board = this.state.board, current = board.objects.find(o => o.id === id);
    if (!current || !Object.keys(images).length) return;
    const linked = { ...(current.content.images as Record<string, string> | undefined), ...imageIds(images) };
    this.changed({ ...board, assets: registered(board, Object.values(images)), objects: board.objects.map(o => o === current ? setLocal(o, 'images', linked) : o) });
  }
  documentDraft(id: string, status?: DocumentDraftStatus) {
    if (this.documentDrafts.get(id) === status) return;
    if (status) this.documentDrafts.set(id, status);
    else this.documentDrafts.delete(id);
    this.publish({ ...this.state });
  }
  get documentStatus() {
    const statuses = [...this.documentDrafts.values()];
    return statuses.includes('error') ? 'error' : statuses.includes('saving') ? 'saving' : statuses.includes('unsaved') ? 'unsaved' : 'saved';
  }
  /** The host serves an asset only once a board save has registered it. */
  hasSavedAsset = (id: string) => Object.hasOwn(this.base.assets, id);
  hasSavedDocumentAsset(object: BoardObject) {
    return this.documentDrafts.get(object.id) !== 'saving' && this.hasSavedAsset(String(object.content.assetId));
  }
  isDocumentVersionPending(object: BoardObject) {
    return this.base.objects.find(o => o.id === object.id)?.content.assetId !== object.content.assetId;
  }
  /** Replaces the source and registers its file in the same board save. */
  updateDocument(original: BoardObject, source: NewAsset, wasPending: boolean) {
    const board = this.state.board, current = board.objects.find(o => o.id === original.id);
    const version = current && versionOf(current, 'assetId');
    const acknowledged = wasPending && current && version === this.savedDocumentVersions.get(current.id);
    if (!current || current.content.assetId !== original.content.assetId || (!acknowledged &&
      (original.incarnation === 0 ? version !== current.incarnation : current.incarnation !== original.incarnation || version !== versionOf(original, 'assetId')))) {
      throw new BoardError(`${DOCUMENT_CONFLICT} Copy your draft before discarding it.`, 409);
    }
    const asset = matchingAsset(board.assets, source) ?? { ...source, path: assetPath(source), provenance: { createdBy: board.ownerId, createdAt: board.updatedAt } };
    this.changed({ ...board, assets: { ...board.assets, [source.id]: asset }, objects: board.objects.map(o => o === current ? setLocal(o, 'assetId', source.id) : o) });
  }
  /** Pastes a copy as new objects moved by `offset`. Returns the new top-level objects and how many pictures were left out. */
  paste(clip: Clip, offset: { x: number; y: number }): { roots: string[]; missing: number } {
    const board = this.state.board, { objects, connections, roots, missing } = pasteClip(board, clip, offset);
    if (objects.length) this.changed({ ...board, objects: [...board.objects, ...objects], order: [...board.order, ...objects.map(o => o.id)], connections: [...board.connections, ...connections] });
    return { roots, missing };
  }
  /** Adds the first message in a discussion, or appends it if the board discussion already exists. */
  discuss(objectId: string | null, text: string, selection: string[] = [], area?: Area): string {
    const board = this.state.board, origin = board.objects.find(o => o.id === objectId), id = crypto.randomUUID();
    if (objectId !== null && !origin) return id;
    const existing = objectId === null && board.discussions.find(d => d.origin.objectId === null);
    if (existing) {
      this.reply(existing.id, text, selection, undefined, area);
      return existing.id;
    }
    const message = pendingMessage({ id: crypto.randomUUID(), text, mentions: mentionsIn(text, board.participants), selection, area });
    const source = origin ? { objectId: origin.id, incarnation: origin.incarnation, type: origin.type }
      : BOARD_DISCUSSION_ORIGIN;
    this.changed({ ...board, discussions: [...board.discussions, { id, origin: source, createdBy: PENDING_AUTHOR, createdAt: message.createdAt, messages: [message] }] });
    return id;
  }
  /** Adds a message to a discussion. */
  reply(discussionId: string, text: string, selection: string[] = [], replyTo?: string, area?: Area) {
    const board = this.state.board, message = pendingMessage({ id: crypto.randomUUID(), text, mentions: mentionsIn(text, board.participants), selection, replyTo, area });
    this.changed({ ...board, discussions: board.discussions.map(d => d.id === discussionId ? { ...d, messages: [...d.messages, message] } : d) });
  }
  /** Posts to the board discussion or the latest discussion of an object. */
  post(objectId: string | null, text: string, selection: string[] = [], replyTo?: string, area?: Area) {
    if (replyTo !== undefined) {
      const discussion = this.state.board.discussions.find(d => d.origin.objectId === objectId && d.messages.some(m => m.id === replyTo));
      if (discussion) this.reply(discussion.id, text, selection, replyTo, area);
      return;
    }
    // Writing in an archived conversation brings it back.
    if (objectId !== null) this.archive(objectId, false);
    const latest = this.state.board.discussions.findLast(d => d.origin.objectId === objectId);
    if (latest) this.reply(latest.id, text, selection, undefined, area); else this.discuss(objectId, text, selection, area);
  }
  /** Archives or restores every discussion started from `objectId`. */
  archive(objectId: string, archived: boolean) {
    const board = this.state.board, at = new Date().toISOString();
    if (!board.discussions.some(d => d.origin.objectId === objectId && !d.archived === archived)) return;
    this.changed({ ...board, discussions: board.discussions.map(d => {
      if (d.origin.objectId !== objectId) return d;
      const { archived: was, ...rest } = d;
      return archived ? { ...rest, archived: was ?? { by: PENDING_AUTHOR, at } } : rest;
    }) });
  }
  /** Deletes every discussion started from `objectId`, for everyone. */
  deleteDiscussion(objectId: string) {
    const board = this.state.board;
    this.changed({ ...board, discussions: board.discussions.filter(d => d.origin.objectId !== objectId) });
  }
  /** Adds a folder to the Discussions list and returns its identity. */
  createFolder(name: string = DEFAULT_FOLDER_NAME): string {
    const id = crypto.randomUUID();
    this.changed(overlay(this.state.board, [{ type: 'create-folder', folder: { id, name } }]));
    return id;
  }
  renameFolder(folderId: string, name: string) {
    const board = this.state.board;
    if (board.folders.some(f => f.id === folderId && f.name !== name)) this.changed(overlay(board, [{ type: 'rename-folder', folderId, name }]));
  }
  /** Deletes a folder for everyone; its conversations return to the list. */
  deleteFolder(folderId: string) {
    const board = this.state.board;
    if (board.folders.some(f => f.id === folderId)) this.changed(overlay(board, [{ type: 'delete-folder', folderId }]));
  }
  /** Puts every discussion started from `objectId` in a folder, or back in the list when `folderId` is null. The board discussion stays where it is. */
  moveToFolder(objectId: string | null, folderId: string | null) {
    const board = this.state.board;
    if (objectId === null || (folderId !== null && !board.folders.some(f => f.id === folderId))) return;
    const moves = board.discussions.filter(d => d.origin.objectId === objectId && (d.folderId ?? null) !== folderId)
      .map((d): Command => ({ type: 'move-discussion', discussionId: d.id, folderId }));
    if (moves.length) this.changed(overlay(board, moves));
  }
  react(messageId: string, emoji: ReactionEmoji, participantId: string, active: boolean) {
    this.changed(overlay(this.state.board, [{ type: 'react', messageId, emoji, participantId, active }]));
  }
  /** Changes the shared board name through the normal save queue. */
  setTitle(title: string) { this.changed({ ...this.state.board, title }); }
  /** Changes the name others see for `participantId`, who may not have saved anything yet. */
  rename(participantId: string, name: string) {
    this.changed({ ...this.state.board, participants: withName(this.state.board.participants, participantId, name) });
  }
  /** Changes the icon others see for `participantId`, who may not have saved anything yet. */
  setIcon(participantId: string, icon: string) {
    this.changed({ ...this.state.board, participants: withIcon(this.state.board.participants, participantId, icon) });
  }
  /**
   * Puts `participantId` on the board as `name`, holding `icon` when one is free, saving both together.
   * The board shows them only once the host accepts; otherwise it rejects with the host's reason and nothing changes here.
   */
  async join(participantId: string, name: string, selection?: string | NewAsset): Promise<void> {
    while (this.running) await this.running;
    if (!(this.sync.kind === 'idle' || this.sync.kind === 'conflict' || this.sync.kind === 'stale')) throw new BoardError('Another change is still saving.', 409);
    const image = typeof selection === 'object' ? selection : undefined;
    const icon = typeof selection === 'string' ? selection : image && `asset/${image.id}`;
    const base = this.base, participants = withName(base.participants, participantId, name);
    const candidate = { ...base, assets: image ? registered(base, [image]) : base.assets, participants: icon ? withIcon(participants, participantId, icon) : participants };
    const request = { id: crypto.randomUUID(), commands: diff(base, candidate) };
    this.dispatch({ type: 'join-begin' });
    const work = async () => {
      let confirmed: Board;
      try { confirmed = await this.transport(request, this.base); } catch (cause) { this.dispatch({ type: 'join-failed' }); throw cause; }
      const draft = diff(base, this.state.board);
      this.undoRevisions = []; this.redoRevisions = [];
      const board = this.adopt(confirmed, draft);
      this.dispatch({ type: 'join-done' });
      this.publish({ ...this.state, board, status: draft.length ? 'unsaved' : 'saved', error: '' });
    };
    const joining = work();
    this.running = joining.then(() => undefined, () => undefined);
    void this.running.finally(() => { this.running = undefined; this.publish({ ...this.state }); this.schedule(); });
    await joining;
  }
  /** Brings objects, with everything inside them, in front of all others, or sends them behind all others, keeping their own stacking. */
  arrange(ids: string[], to: 'front' | 'back') {
    const board = this.state.board, moving = new Set(ids.flatMap(id => subtree(board, id)));
    const kept = board.order.filter(id => !moving.has(id)), moved = board.order.filter(id => moving.has(id));
    this.changed({ ...board, order: containersBehind(board, to === 'front' ? [...kept, ...moved] : [...moved, ...kept]) });
  }
  layer(id: string, direction: -1 | 1) {
    const order = [...this.state.board.order], index = order.indexOf(id), destination = index + direction;
    if (index < 0 || destination < 0 || destination >= order.length) return;
    const current = order.at(index), neighbour = order.at(destination);
    if (current === undefined || neighbour === undefined) return;
    [order[index], order[destination]] = [neighbour, current];
    this.changed({ ...this.state.board, order: containersBehind(this.state.board, order) });
  }
  get canUndo() { return this.canReverse && this.undoRevisions.length > 0; }
  /** Whether something undone is left to redo, also while a save or an undo is under way. */
  get hasRedo() { return this.redoRevisions.length > 0; }
  get canRedo() { return this.canReverse && this.redoRevisions.length > 0; }
  private get canReverse() { return isQuiet(this.sync) && !this.held && this.state.connected && !this.hasUnsaved(); }
  async reverse(direction: 'undo' | 'redo') {
    if (direction === 'undo' ? !this.canUndo : !this.canRedo) return;
    const target = (direction === 'undo' ? this.undoRevisions : this.redoRevisions).at(-1)!;
    this.dispatch({ type: 'hold-reverse', held: { kind: 'reverse', request: { id: crypto.randomUUID(), commands: [], revert: target, expectedRevision: this.base.revision }, direction, sent: this.state.board, previousRevision: this.base.revision } });
    await this.retryReverse();
  }
  private async retryReverse() {
    const pending = this.held;
    if (pending?.kind !== 'reverse' || this.sync.kind !== 'idle' || !this.state.connected) return;
    this.dispatch({ type: 'reverse-begin' });
    this.publish({ ...this.state, status: 'saving', error: '' });
    try {
      const confirmed = await this.transport(pending.request, this.base);
      const later = diff(pending.sent, this.state.board);
      if (hasNewerChanges(later, confirmed, pending.previousRevision, pending.request.id)) {
        this.undoRevisions = []; this.redoRevisions = [];
        this.dispatch({ type: 'reverse-conflict' });
        this.publish({ ...this.state, status: 'error', error: 'This draft has newer changes on the saved board.' });
        return;
      }
      const receipt = confirmed.history.find(entry => entry.id === pending.request.id);
      if (!receipt) throw new Error(retryMessage);
      const board = this.adopt(confirmed, later);
      if (pending.direction === 'undo') { this.undoRevisions.pop(); this.redoRevisions.push(receipt.revision); }
      else { this.redoRevisions.pop(); this.undoRevisions.push(receipt.revision); }
      if (confirmed.revision !== receipt.revision) { this.undoRevisions = []; this.redoRevisions = []; }
      this.dispatch({ type: 'reverse-done' });
      this.publish({ ...this.state, board, status: later.length ? 'unsaved' : 'saved', error: '' });
    } catch (cause) {
      const status = cause instanceof BoardError ? cause.status : undefined;
      const rejected = status !== undefined && status >= 400 && status < 500;
      this.dispatch({ type: 'reverse-failed', status });
      if (rejected) { this.undoRevisions = []; this.redoRevisions = []; }
      this.publish({ ...this.state, status: 'error', error: cause instanceof Error ? cause.message : retryMessage });
    } finally { this.publish({ ...this.state }); this.schedule(); }
  }
  /** Saves a decision on an agent change. Rejects with the host's reason, such as the field changing again. */
  async resolve(key: ReviewKey, choice: NonNullable<ChangeRequest['resolve']>['choice']): Promise<void> {
    while (this.running) await this.running;
    if (this.sync.kind === 'deciding' || this.sync.kind === 'reversing') throw new BoardError('Another decision is still saving.', 409);
    const request = decide(this.base, key, choice, crypto.randomUUID());
    this.dispatch({ type: 'decide-begin' });
    let end: SyncEvent = { type: 'decide-done' };
    try {
      const confirmed = await this.transport(request, this.base);
      const draft = diff(this.base, this.state.board);
      this.undoRevisions = []; this.redoRevisions = [];
      if (hasNewerChanges(draft, confirmed, this.base.revision)) {
        end = { type: 'decide-conflict' }; this.dispatch(end);
        this.publish({ ...this.state, status: 'error', error: 'This draft has newer changes on the saved board.' });
        return;
      }
      this.publish({ ...this.state, board: this.adopt(confirmed, draft) });
    } catch (cause) { end = { type: 'decide-failed' }; throw cause;
    } finally { this.dispatch(end); this.schedule(); }
  }
  hasUnsaved(): boolean { return !!this.held || this.documentStatus !== 'saved' || diff(this.base, this.state.board).length > 0; }
  /** Whether a newer board from the host could replace the base now: not during a drag, a request in flight or a conflict. */
  takesBoards(): boolean { return !this.gestures && isQuiet(this.sync) && !this.held; }
  receive(board: Board): boolean {
    if (board.id !== this.base.id) return false;
    if (board.revision <= this.base.revision || !this.takesBoards()) return true;
    // Keep the editor mounted if a collaborator deletes its document while a draft is open.
    if (this.base.objects.some(o => this.documentDrafts.has(o.id) && !board.objects.some(incoming => incoming.id === o.id))) return true;
    // A name or icon someone else saved first can never be saved, so the draft lets it go instead of failing every later save.
    // Likewise, archiving or deleting a conversation someone else deleted first has nothing left to do.
    // And a folder someone else deleted first can no longer be renamed, deleted or filled.
    const unsaved = diff(this.base, this.state.board), folders = new Set([...board.folders.map(f => f.id), ...unsaved.flatMap(c => c.type === 'create-folder' ? [c.folder.id] : [])]);
    const draft = unsaved.filter(c => c.type === 'rename' ? !nameProblem(board, c.participantId, c.name)
      : c.type === 'icon' ? !iconProblem(board.participants, c.participantId, c.icon)
      : c.type === 'rename-folder' || c.type === 'delete-folder' ? folders.has(c.folderId)
      : c.type === 'move-discussion' ? (c.folderId === null || folders.has(c.folderId)) && (board.discussions.some(d => d.id === c.discussionId) || unsaved.some(u => u.type === 'discuss' && u.discussion.id === c.discussionId))
      : c.type !== 'archive' && c.type !== 'delete-discussion' || board.discussions.some(d => d.id === c.discussionId));
    if (hasNewerChanges(draft, board, this.base.revision)) return true;
    this.undoRevisions = []; this.redoRevisions = [];
    const shown = this.adopt(board, draft);
    const staleReverse = this.sync.kind === 'stale'; this.dispatch({ type: 'received' });
    this.publish({ ...this.state, board: shown, ...(staleReverse ? { status: draft.length ? 'unsaved' as const : 'saved' as const, error: '' } : {}) });
    if (staleReverse && draft.length) this.schedule();
    return true;
  }
  setConnected(connected: boolean): void {
    if (connected === this.state.connected) return;
    this.publish({ ...this.state, connected });
    if (connected && isBusy(this.sync)) this.dispatch({ type: 'reconnected' });
    else this.schedule();
  }
  save(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (this.sync.kind === 'reversing' || this.sync.kind === 'deciding') return Promise.resolve();
    if (this.held?.kind === 'reverse') return this.retryReverse();
    if (!this.state.connected || inConflict(this.sync)) return Promise.resolve();
    this.dispatch({ type: 'save-begin' });
    const work = async () => {
      while (this.state.connected && (this.held || diff(this.base, this.state.board).length)) {
        const held = this.held;
        const batch = held?.kind === 'save' ? held : { kind: 'save' as const, request: { id: crypto.randomUUID(), commands: diff(this.base, this.state.board) }, sent: this.state.board };
        this.dispatch({ type: 'save-send', held: batch });
        this.publish({ ...this.state, status: 'saving', error: '' });
        try {
          const confirmed = await this.transport(batch.request, this.base);
          const later = diff(batch.sent, this.state.board);
          if (batch.request.commands.some(command => command.type === 'set' && command.field === 'assetId')) {
            const receipt = confirmed.history.findLast(entry => entry.id === batch.request.id);
            if (receipt) for (const effect of receipt.effects) {
              if (effect.target === 'field' && effect.field === 'assetId' && effect.objectId) this.savedDocumentVersions.set(effect.objectId, receipt.revision);
            }
          }
          if (hasNewerChanges(later, confirmed, this.base.revision, batch.request.id)) {
            this.dispatch({ type: 'save-conflict' });
            this.publish({ ...this.state, status: 'error', error: 'This draft has newer changes on the saved board.' });
            return;
          }
          this.dispatch({ type: 'save-confirmed' });
          const receipt = confirmed.history.findLast(entry => entry.id === batch.request.id);
          if (receipt && receipt.revision === confirmed.revision && receipt.effects.length && receipt.effects.every(effect => ['title', 'object', 'field', 'order', 'order-change', 'connection', 'connection-field', 'asset'].includes(effect.target))) this.undoRevisions.push(receipt.revision);
          else this.undoRevisions = [];
          this.redoRevisions = [];
          this.publish({ ...this.state, board: this.adopt(confirmed, later), status: later.length ? 'saving' : 'saved', error: '' });
        } catch (cause) {
          const status = cause instanceof BoardError ? cause.status : undefined;
          this.dispatch({ type: 'save-failed', status });
          if (status !== undefined && rejectedStatuses.has(status)) {
            // Confirmed rejections can be rebuilt from the latest local edits.
            // An uncertain outcome keeps the original request and its receipt ID.
            if (diff(batch.sent, this.state.board).length) continue;
            clearTimeout(this.timer);
          }
          const error = cause instanceof Error && cause.message ? cause.message : retryMessage;
          this.publish({ ...this.state, status: 'error', error });
          return;
        }
      }
      if (this.state.status !== 'saved') {
        this.publish({ ...this.state, status: diff(this.base, this.state.board).length ? 'unsaved' : 'saved', error: '' });
      }
    };
    this.running = work().finally(() => {
      this.running = undefined;
      const resume = this.sync.kind === 'saving' && this.sync.resume;
      this.dispatch({ type: 'save-end' });
      this.publish({ ...this.state });
      if (resume && this.hasUnsaved()) this.schedule();
    });
    return this.running;
  }
  dispose() { clearTimeout(this.timer); this.listeners.clear(); }
}
