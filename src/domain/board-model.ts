import { isRecord } from './validation.ts';

export type ImageCrop = { x: number; y: number; width: number; height: number };
export const FULL_IMAGE: ImageCrop = { x: 0, y: 0, width: 1, height: 1 };

/** `icon` identifies a unique pack icon or an uploaded board asset. */
export type Actor = { id: string; name: string; kind: 'human' | 'agent'; icon?: string | undefined };
export type Geometry = { x: number; y: number; width: number; height: number; rotation: number };
export const MAX_COORDINATE = 1e7;
export const PAINT_PATTERN = /^(#[0-9a-fA-F]{6}|transparent)$/;
export const CONNECTOR_PAINT_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const OBJECT_SIZE_LIMITS = {
  width: { min: 64, max: 8192 },
  height: { min: 48, max: 8192 },
} as const;
export const TEXT_STYLES = ['default', 'regular', 'bold', 'italic', 'bold-italic'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];
export const TEXT_ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;
/** Optional saved style values stay unknown until their individual guards accept them. */
export type ObjectStyle = {
  fill: string; stroke: string; color: string;
  textStyle?: unknown; textSize?: unknown; textAlign?: unknown; textOpacity?: unknown;
  strokePattern?: unknown; strokeWidth?: unknown; fillTransparency?: unknown;
};
export const PAINT_FIELDS = ['fill', 'stroke', 'color'] as const;
export const STROKE_PATTERNS = ['solid', 'dashed', 'dotted'] as const;
export type StrokePattern = (typeof STROKE_PATTERNS)[number];
export const OPTIONAL_STYLE_FIELDS = ['textStyle', 'textSize', 'textAlign', 'textOpacity', 'strokePattern', 'strokeWidth', 'fillTransparency'] as const;

export function isStrokePattern(value: unknown): value is StrokePattern { return STROKE_PATTERNS.some(pattern => pattern === value); }
function integerInRange(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}
export function isStrokeWidth(value: unknown): value is number {
  return integerInRange(value, 1, 32);
}
/** How see-through an object's fill is: whole percent, 0 solid to 100 invisible. */
export function isFillTransparency(value: unknown): value is number {
  return integerInRange(value, 0, 100);
}
export const TEXT_SIZE_LIMITS = { min: 8, max: 96 };
export function isTextStyle(value: unknown): value is TextStyle { return TEXT_STYLES.some(option => option === value); }
export function isTextAlignment(value: unknown): value is (typeof TEXT_ALIGNMENTS)[number] { return TEXT_ALIGNMENTS.some(option => option === value); }
export function isTextOpacity(value: unknown): value is number {
  return integerInRange(value, 0, 100);
}
export function isTextSize(value: unknown): value is number {
  return integerInRange(value, TEXT_SIZE_LIMITS.min, TEXT_SIZE_LIMITS.max);
}

/** Every command a change can carry. `Command` below must name exactly these. */
export const COMMAND_TYPES = ['set-title', 'create', 'set', 'delete', 'order', 'asset', 'connect', 'set-connection', 'disconnect', 'discuss', 'reply', 'react', 'archive', 'delete-discussion', 'create-folder', 'rename-folder', 'delete-folder', 'move-discussion', 'rename', 'icon'] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];
/** Every kind of thing a history effect can change. */
export const EFFECT_TARGETS = ['title', 'object', 'field', 'order', 'order-change', 'connection', 'connection-field', 'asset', 'discussion', 'message', 'reaction', 'folder', 'participant'] as const;
export type EffectTarget = (typeof EFFECT_TARGETS)[number];
export const GEOMETRY_KEYS = ['x', 'y', 'width', 'height', 'rotation'] as const;
/** Assets are named by the SHA-256 of their bytes. */
export const ASSET_ID_PATTERN = /^[0-9a-f]{64}$/;
/** Ends a branch over a closed list: adding a member without handling it here fails to compile. */
export function assertNever(value: never): never { throw new Error(`Unhandled case: ${JSON.stringify(value)}`); }

export const OBJECT_FIELDS = ['name', 'text', 'geometry', 'style', 'parent', 'assetId', 'images', 'shape', 'crop', 'url', 'preview'] as const;
/** Board objects that can hold a registered artifact. */
export const isAssetObjectType = (type: string) => type === 'document' || type === 'image';
export type Field = (typeof OBJECT_FIELDS)[number];
/** Fields stored in an object's content. */
const CONTENT_FIELDS = ['text', 'assetId', 'images', 'shape', 'crop', 'url', 'preview'] as const;
/** The fields an object of `type` has. */
export const fieldsOf = (type: string): readonly Field[] => OBJECT_FIELDS.filter(field => {
  if (field === 'assetId') return isAssetObjectType(type);
  if (field === 'crop') return type === 'image';
  if (field === 'images') return type === 'document';
  if (field === 'shape') return type === 'shape';
  if (field === 'url' || field === 'preview') return type === 'link';
  return true;
});
/** Fields kept in an object's `content`. */
export const inContent = (field: Field): field is (typeof CONTENT_FIELDS)[number] => (CONTENT_FIELDS as readonly Field[]).includes(field);
export const CONTAINER_TYPES = ['group', 'section'];
/** Outlines a `shape` object can take, named in its `content.shape`. */
export const SHAPE_KINDS = ['rectangle', 'circle', 'pill', 'diamond', 'rounded', 'hexagon', 'parallelogram', 'cylinder', 'horizontal-cylinder', 'document', 'cloud', 'person', 'table'] as const;
export type ShapeKind = typeof SHAPE_KINDS[number];
/** Shapes saved before kinds existed, or of a kind this version does not know, keep the rounded square shapes always had. */
export function shapeKind(object: { content: { text: string; shape?: unknown } }): ShapeKind {
  const kind = object.content.shape;
  return (SHAPE_KINDS as readonly unknown[]).includes(kind) ? kind as ShapeKind : 'rounded';
}
export type StrokePoint = [x: number, y: number];
export const MAX_STROKE_POINTS = 8192;
export type BoardObject = {
  id: string; type: ObjectType | UnknownObjectType; name?: string; nameNumber?: number;
  content: { text: string; assetId?: unknown; images?: unknown; shape?: unknown; crop?: unknown; points?: unknown; url?: unknown; preview?: unknown };
  geometry: Geometry; style: ObjectStyle; parent?: string | null; incarnation: number; revision: number;
  versions: Record<'text' | 'geometry' | 'style', number> & Partial<Record<Field, number>>;
  provenance: { createdBy: string; createdAt: string; updatedBy: string; updatedAt: string };
};

const objectTypes = { note: 'Note', text: 'Text', shape: 'Shape', image: 'Image', document: 'Document', group: 'Group', section: 'Section', stroke: 'Pen stroke', sticker: 'Sticker', link: 'Link' };
/** The object types this version can create and render by name. */
export type ObjectType = keyof typeof objectTypes;
declare const unknownObjectType: unique symbol;
/** Opaque strings admitted by boundary validation keep future saved objects intact without accepting typed misspellings. */
type UnknownObjectType = string & { readonly [unknownObjectType]: true };
function isObjectType(type: string): type is ObjectType { return Object.hasOwn(objectTypes, type); }
/** The singular label for a board object type, shared by references and the canvas. */
export const objectTypeName = (type: string): string => isObjectType(type) ? objectTypes[type] : 'Object';

function objectIds(board: Board): string[] {
  return [...new Set([...board.history.flatMap(e => e.effects.filter(f => f.target === 'object').filter(f => f.after.exists).map(f => f.objectId)), ...board.objects.map(o => o.id)])];
}
/** The number an object without a name of its own shows, by ID, for objects saved before numbers were. */
export const objectNumbers = (board: Board): Map<string, number> => new Map(objectIds(board).map((id, i) => [id, i + 1]));
export function nextObjectNumber(board: Board): number {
  return Math.max(objectIds(board).length, ...board.objects.map(o => o.nameNumber ?? 0),
    ...board.history.flatMap(e => e.effects.map(f => (f.after.value as BoardObject | undefined)?.nameNumber ?? 0))) + 1;
}
/** The most recent saved object, even after removal, for references that outlive it. */
export function referencedObject(board: Board, id: string): BoardObject | undefined {
  const current = board.objects.find(o => o.id === id);
  if (current) return current;
  for (const entry of [...board.history].reverse()) for (const effect of entry.effects) {
    if (effect.target === 'object' && effect.objectId === id && effect.before.exists) return effect.before.value as BoardObject;
  }
}
/** The same readable reference for people and agents, including older saved objects. */
export function objectName(board: Board, object: BoardObject, longest = 40): string {
  if (object.name) return object.name;
  const file = board.assets[String(object.content.assetId)];
  const firstLine = isAssetObjectType(object.type) && file ? file.name : object.content.text.trim().split(/[\r\n\u2028\u2029]/, 1)[0]!;
  const text = firstLine.replace(/\s+/g, ' ').trim();
  if (text) return text.length > longest ? text.slice(0, longest - 1) + '\u2026' : text;
  const kind = object.type === 'shape' ? shapeKind(object).replace(/-/g, ' ') : objectTypeName(object.type);
  return `${kind.slice(0, 1).toUpperCase() + kind.slice(1)} ${object.nameNumber ?? objectIds(board).indexOf(object.id) + 1}`;
}

export type Handle = 'top' | 'right' | 'bottom' | 'left';
export type Endpoint = { objectId: string; handle: Handle };
export type ConnectionEnds = { source: Endpoint; target: Endpoint };
export type ConnectionStyle = { stroke: string; arrow: 'none' | 'end' | 'both' };
export type ConnectionField = 'ends' | 'label' | 'style';
export const CONNECTION_FIELDS = ['ends', 'label', 'style'] as const;
export type Connection = {
  id: string; ends: ConnectionEnds; label: string; style: ConnectionStyle; incarnation: number; revision: number;
  versions: Record<ConnectionField, number>;
  provenance: BoardObject['provenance'];
};
export type NewConnection = Pick<Connection, 'id' | 'ends' | 'label' | 'style'>;

export const MARKDOWN_TYPE = 'text/markdown';
export const HTML_TYPE = 'text/html';
export const ASSET_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', [MARKDOWN_TYPE]: 'md', [HTML_TYPE]: 'html' };
export const DOCUMENT_CONFLICT = 'This document has newer changes.';
export const isImageType = (mediaType: string) => mediaType.startsWith('image/') && Object.hasOwn(ASSET_TYPES, mediaType);
export const isDocumentType = (mediaType: string) => mediaType === MARKDOWN_TYPE || mediaType === HTML_TYPE;
export const ASSET_TYPES_MESSAGE = 'Add PNG, JPEG, GIF, WebP or SVG images, or Markdown or HTML documents, up to 25 MB.';
export const MAX_ASSET_BYTES = 25_000_000;
export type Asset = { id: string; mediaType: string; size: number; name: string; path: string; provenance: { createdBy: string; createdAt: string } };
export type NewAsset = Pick<Asset, 'id' | 'mediaType' | 'size' | 'name'> & { path?: string; provenance?: unknown };
export const assetPath = (asset: Pick<Asset, 'id' | 'mediaType'>) => `assets/${asset.id}.${ASSET_TYPES[asset.mediaType]}`;
/** Identical bytes share a record and must agree on how those bytes are served. */
export function matchingAsset(assets: Record<string, Asset>, asset: NewAsset, conflictStatus = 400): Asset | undefined {
  const existing = assets[asset.id];
  if (existing && existing.mediaType !== asset.mediaType) throw new BoardError('These bytes are already on the board as a different file type.', conflictStatus);
  return existing;
}

export const REACTION_EMOJIS = ['👍', '❤️', '🙌', '😂', '👀', '🎉'] as const;
export type ReactionEmoji = typeof REACTION_EMOJIS[number];
type Reaction = { emoji: ReactionEmoji; participantIds: string[] };

/** How many points a circled area's loop keeps, and how many objects it lists. */
export const MAX_AREA_POINTS = 64, MAX_AREA_OBJECTS = 500;
/** Part of the board a person circled: the loop in board coordinates, and the objects that were inside it. */
export type Area = { points: StrokePoint[]; objectIds: string[] };

/** A message in a discussion. The authority stamps its author and time. `selection` lists the board objects selected when it was sent. */
export type Message = {
  id: string; text: string; mentions: string[]; selection?: string[]; area?: Area | undefined; replyTo?: string | undefined; reactions?: Reaction[];
  /** Up to `MAX_SUGGESTIONS` replies an agent offers with its answer, shown as buttons until someone replies. */
  suggestions?: string[];
  authorId: string; createdAt: string;
};
export type NewMessage = Pick<Message, 'id' | 'text' | 'selection' | 'area' | 'replyTo' | 'suggestions'> & { mentions?: string[] };

export const BOARD_DISCUSSION_ORIGIN = Object.freeze({ objectId: null, incarnation: 0, type: 'board' } as const);
/** A board-wide conversation or one that retains its origin object?s identity after removal. */
export type Discussion = {
  id: string; origin: { objectId: string; incarnation: number; type: string } | typeof BOARD_DISCUSSION_ORIGIN;
  createdBy: string; createdAt: string; messages: Message[];
  /** Who archived an object discussion and when; absent while it is active. */
  archived?: { by: string; at: string };
  /** The folder this conversation sits in; absent for one in the list. The board discussion never has one. */
  folderId?: string;
};
/** A shared group of conversations in the Discussions list. Which folders one person has open is theirs alone, never saved here. */
export type Folder = { id: string; name: string; createdBy: string; createdAt: string };
export const MAX_FOLDER_NAME_LENGTH = 60;
export const DEFAULT_FOLDER_NAME = 'New folder';
export const MAX_FOLDERS = 100;
type NewFolder = Pick<Folder, 'id' | 'name'>;
type NewDiscussion = { id: string; objectId: string | null; message: NewMessage };
export const MAX_MESSAGE_LENGTH = 10_000;
export const MAX_SUGGESTIONS = 3, MAX_SUGGESTION_LENGTH = 40;
export const SUGGESTIONS_RULE = `Offer one to ${MAX_SUGGESTIONS} different quick replies of up to ${MAX_SUGGESTION_LENGTH} characters, each on one line and without @.`;

type Cell = { exists: boolean; value?: unknown };
type EffectValues = { before: Cell; after: Cell; beforeVersion: number };
/** Each history target carries only its own identity and field vocabulary. */
export type Effect = EffectValues & (
  | { target: 'title' }
  | { target: 'order' } // the whole stack before and after, only in older boards
  | { target: 'order-change' }
  | { target: 'object'; objectId: string; incarnation?: number }
  | { target: 'field'; objectId: string; field: Field; incarnation: number; reviewText?: true }
  | { target: 'connection'; connectionId: string; incarnation?: number }
  | { target: 'connection-field'; connectionId: string; field: ConnectionField; incarnation: number }
  | { target: 'asset'; assetId: string }
  | { target: 'discussion'; discussionId: string }
  | { target: 'message'; discussionId: string; messageId: string }
  | { target: 'reaction'; discussionId: string; messageId: string; participantId: string; emoji: ReactionEmoji }
  | { target: 'folder'; folderId: string }
  | { target: 'participant'; participantId: string; field?: 'icon' }
);
// A new tag must be added to both the runtime vocabulary and the discriminated union.
type Difference<A, B> = Exclude<A, B> | Exclude<B, A>;
type AssertEmpty<T extends never> = T;
type EffectListsAgree = AssertEmpty<Difference<EffectTarget, Effect['target']>>;
export type AgentConflict = {
  id: string; field: string; basedOn: number; changedAt: number; current: unknown; proposed: unknown;
  reason: 'changed' | 'removed' | 'incarnation'; expected?: number; requiresBatch?: true;
};
export type AgentChange = {
  basedOn: number; conflicts?: AgentConflict[];
  agentReceipt: { fingerprint: string; result: Record<string, unknown> };
};
/** A collaborator's decision on an agent change, made against the field's revision `against`. */
export type Resolution = { taskId: string; revision: number; id: string; field: string; choice: 'keep' | 'apply' | 'restore'; against: number };
export type HistoryEntry = Partial<AgentChange> & {
  id: string; revision: number; actorId: string; timestamp: string; kind: 'change';
  effects: Effect[]; taskId?: string; resolution?: Resolution; reverts?: number;
};

export type Board = {
  format: 'frames-board'; version: 1 | 2; id: string; title: string;
  revision: number; orderRevision: number; createdAt: string; updatedAt: string; ownerId: string;
  participants: Record<string, Actor>; objects: BoardObject[]; order: string[];
  connections: Connection[]; assets: Record<string, Asset>; discussions: Discussion[]; folders: Folder[]; tombstones: Record<string, number>;
  history: HistoryEntry[]; extensions: Record<string, unknown>;
};

export type NewObject = Pick<BoardObject, 'id' | 'type' | 'content' | 'geometry' | 'style' | 'name' | 'nameNumber' | 'parent'>;
export type Command =
  | { type: 'set-title'; title: string; expected: number }
  | { type: 'create'; object: NewObject }
  | { type: 'set'; objectId: string; field: Field; value: unknown; expected: number; incarnation: number }
  | { type: 'delete'; objectId: string; expected: number; incarnation: number }
  | { type: 'order'; order: string[]; expected: number }
  | { type: 'asset'; asset: NewAsset }
  | { type: 'connect'; connection: NewConnection }
  | { type: 'set-connection'; connectionId: string; field: ConnectionField; value: unknown; expected: number; incarnation: number }
  | { type: 'disconnect'; connectionId: string; expected: number; incarnation: number }
  | { type: 'discuss'; discussion: NewDiscussion }
  | { type: 'reply'; discussionId: string; message: NewMessage }
  | { type: 'react'; messageId: string; emoji: ReactionEmoji; participantId: string; active: boolean }
  | { type: 'archive'; discussionId: string; archived: boolean }
  | { type: 'delete-discussion'; discussionId: string }
  | { type: 'create-folder'; folder: NewFolder }
  | { type: 'rename-folder'; folderId: string; name: string }
  | { type: 'delete-folder'; folderId: string }
  | { type: 'move-discussion'; discussionId: string; folderId: string | null }
  | { type: 'rename'; participantId: string; name: string }
  | { type: 'icon'; participantId: string; icon: string; ifFree?: true };
type CommandListsAgree = AssertEmpty<Difference<CommandType, Command['type']>>;
export const MAX_BOARD_TITLE_LENGTH = 120;
/** The last committed title write; older boards start at zero. */
export function titleVersion(board: Board): number {
  return board.history.findLast(entry => entry.effects.some(effect => effect.target === 'title'))?.revision ?? 0;
}
export type ChangeRequest = { id: string; commands: Command[]; revert?: number; expectedRevision?: number; taskId?: string | undefined; resolve?: Resolution };

export class BoardError extends Error {
  status: number;
  /** The object, connector, discussion or file the rejected change was about. */
  id: string | undefined;
  constructor(message: string, status = 400, id?: string) { super(message); this.status = status; this.id = id; }
}

/** An object followed by everything nested inside it. */
export function subtree(board: Board, id: string): string[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const o of board.objects) if (o.parent === ids[i]) ids.push(o.id);
  return ids;
}
/** `order` with every object kept in front of the containers it sits in, moving it just above its container when needed. */
export function containersBehind(board: Board, order: string[]): string[] {
  const parentOf = new Map(board.objects.map(o => [o.id, o.parent ?? undefined])), listed = new Set(order), placed = new Set<string>(), waiting = new Map<string, string[]>(), result: string[] = [];
  const place = (id: string) => {
    result.push(id); placed.add(id);
    const children = waiting.get(id) ?? []; waiting.delete(id); children.forEach(place);
  };
  for (const id of order) {
    const parent = parentOf.get(id);
    if (parent && listed.has(parent) && !placed.has(parent)) waiting.set(parent, [...waiting.get(parent) ?? [], id]); else place(id);
  }
  return result;
}
/** The objects of a board by ID, for looking up many of them. */
export const objectsById = (board: Board): Map<string, BoardObject> => new Map(board.objects.map(o => [o.id, o]));
/** An object's geometry in canvas coordinates, adding the positions of the containers it sits in. For many objects of one board, make `byId` once and pass it. */
export function canvasGeometry(board: Board, id: string, byId: ReadonlyMap<string, BoardObject> = objectsById(board)): Geometry {
  const object = byId.get(id)!;
  let { x, y } = object.geometry;
  for (let parent = object.parent; parent;) {
    const container = byId.get(parent);
    if (!container) break;
    x += container.geometry.x; y += container.geometry.y; parent = container.parent;
  }
  return { ...object.geometry, x, y };
}

export const clone = <T,>(v: T): T => structuredClone(v);

export const versionOf = (object: BoardObject, field: Field): number => object.versions[field] ?? object.incarnation;

export function valueAt(object: BoardObject, field: Field): unknown {
  if (field === 'name') return object.name ?? '';
  if (field === 'shape') return object.content.shape ?? shapeKind(object);
  if (field === 'crop') return object.content.crop ?? null;
  if (field === 'images') return object.content.images ?? {};
  if (field === 'url') return object.content.url ?? '';
  if (field === 'preview') return object.content.preview ?? null;
  if (inContent(field)) return object.content[field];
  return field === 'parent' ? object.parent ?? null : object[field];
}
/** JSON with stable object key order for comparisons and request receipts. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
export function setLocal(object: BoardObject, field: Field, value: unknown): BoardObject {
  if (inContent(field)) return { ...object, content: { ...object.content, [field]: value } };
  if (field === 'name') return { ...object, name: value as string };
  if (field === 'parent') return { ...object, parent: value as string | null };
  return { ...object, [field]: { ...object[field], ...(value as Record<string, unknown>) } };
}

export function setConnectionLocal(connection: Connection, field: ConnectionField, value: unknown): Connection {
  if (field === 'label') return { ...connection, label: value as string };
  return { ...connection, [field]: { ...connection[field], ...(value as Record<string, unknown>) } };
}

export function messageTarget(board: Board, messageId: string) {
  for (const discussion of board.discussions) {
    const message = discussion.messages.find(m => m.id === messageId);
    if (message) return { discussion, message };
  }
}
export function hasReaction(message: Message, emoji: ReactionEmoji, participantId: string): boolean {
  return message.reactions?.some(reaction => reaction.emoji === emoji && reaction.participantIds.includes(participantId)) ?? false;
}
export function setReaction(message: Message, { emoji, participantId, active }: Extract<Command, { type: 'react' }>) {
  const reactions = message.reactions ?? [];
  const existing = reactions.find(reaction => reaction.emoji === emoji);
  const participants = new Set(existing?.participantIds);
  if (active) participants.add(participantId); else participants.delete(participantId);
  if (existing && participants.size) existing.participantIds = [...participants];
  else if (existing) reactions.splice(reactions.indexOf(existing), 1);
  else if (active) reactions.push({ emoji, participantIds: [participantId] });
  if (reactions.length) message.reactions = reactions; else delete message.reactions;
}

/** What a message says about the board and its thread, copied field by field so nothing else travels with it. */
export function messageContext(message: Pick<Message, 'selection' | 'area' | 'replyTo'>): Pick<Message, 'selection' | 'area' | 'replyTo'> {
  return {
    ...(message.selection?.length ? { selection: [...message.selection] } : {}),
    ...(message.area ? { area: { points: message.area.points.map(([x, y]): StrokePoint => [x, y]), objectIds: [...message.area.objectIds] } } : {}),
    ...(message.replyTo !== undefined ? { replyTo: message.replyTo } : {}),
  };
}
