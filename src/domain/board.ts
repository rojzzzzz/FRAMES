import { checkResolution, checkSavedResolution, needsTextReview } from './agent-review.ts';
import { isId as id, isRecord } from './validation.ts';
import { nameProblem, withIcon, withName } from './participants.ts';
import { iconAssetId, iconAssetProblem, iconProblem, isTaken } from './participant-icons.ts';

export type ImageCrop = { x: number; y: number; width: number; height: number };
export const FULL_IMAGE: ImageCrop = { x: 0, y: 0, width: 1, height: 1 };
function isImageCrop(value: unknown): value is ImageCrop | null {
  if (value === null) return true;
  if (!record(value)) return false;
  const { x, y, width, height } = value;
  return [x, y, width, height].every(n => typeof n === 'number' && Number.isFinite(n)) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000000001 && y + height <= 1.000000001;
}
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
const PAINT_FIELDS = ['fill', 'stroke', 'color'] as const;
export const STROKE_PATTERNS = ['solid', 'dashed', 'dotted'] as const;
export type StrokePattern = (typeof STROKE_PATTERNS)[number];
const OPTIONAL_STYLE_FIELDS = ['textStyle', 'textSize', 'textAlign', 'textOpacity', 'strokePattern', 'strokeWidth', 'fillTransparency'] as const;
const STYLE_FIELDS = [...PAINT_FIELDS, ...OPTIONAL_STYLE_FIELDS] as readonly string[];
export function isStrokePattern(value: unknown): value is StrokePattern { return STROKE_PATTERNS.some(pattern => pattern === value); }
export function isStrokeWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 32;
}
/** How see-through an object's fill is: whole percent, 0 solid to 100 invisible. */
export function isFillTransparency(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}
export const TEXT_SIZE_LIMITS = { min: 8, max: 96 };
export function isTextStyle(value: unknown): value is TextStyle { return TEXT_STYLES.some(option => option === value); }
export function isTextAlignment(value: unknown): value is (typeof TEXT_ALIGNMENTS)[number] { return TEXT_ALIGNMENTS.some(option => option === value); }
export function isTextOpacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}
export function isTextSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= TEXT_SIZE_LIMITS.min && value <= TEXT_SIZE_LIMITS.max;
}
/** Every command a change can carry. `Command` below must name exactly these. */
export const COMMAND_TYPES = ['set-title', 'create', 'set', 'delete', 'order', 'asset', 'connect', 'set-connection', 'disconnect', 'discuss', 'reply', 'react', 'archive', 'delete-discussion', 'rename', 'icon'] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];
/** Every kind of thing a history effect can change. */
export const EFFECT_TARGETS = ['title', 'object', 'field', 'order', 'connection', 'connection-field', 'asset', 'discussion', 'message', 'reaction', 'participant'] as const;
type EffectTarget = (typeof EFFECT_TARGETS)[number];
const GEOMETRY_KEYS = ['x', 'y', 'width', 'height', 'rotation'] as const;
/** Assets are named by the SHA-256 of their bytes. */
export const ASSET_ID_PATTERN = /^[0-9a-f]{64}$/;
/** Ends a branch over a closed list: adding a member without handling it here fails to compile. */
function assertNever(value: never): never { throw new Error(`Unhandled case: ${JSON.stringify(value)}`); }
export const OBJECT_FIELDS = ['name', 'text', 'geometry', 'style', 'parent', 'assetId', 'images', 'shape', 'crop'] as const;
/** Board objects that can hold a registered artifact. */
export const isAssetObjectType = (type: string) => type === 'document' || type === 'image';
export type Field = (typeof OBJECT_FIELDS)[number];
/** Fields stored in an object's content. */
const CONTENT_FIELDS = ['text', 'assetId', 'images', 'shape', 'crop'] as const;
/** The fields an object of `type` has. */
const fieldsOf = (type: string): readonly Field[] => OBJECT_FIELDS.filter(field => {
  if (field === 'assetId') return isAssetObjectType(type);
  if (field === 'crop') return type === 'image';
  if (field === 'images') return type === 'document';
  if (field === 'shape') return type === 'shape';
  return true;
});
/** Fields kept in an object's `content`. */
const inContent = (field: Field): field is (typeof CONTENT_FIELDS)[number] => (CONTENT_FIELDS as readonly Field[]).includes(field);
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
  id: string; type: ObjectType | UnknownObjectType; name?: string; nameNumber?: number; content: { text: string; assetId?: unknown; images?: unknown; shape?: unknown; crop?: unknown; points?: unknown };
  geometry: Geometry; style: ObjectStyle; parent?: string | null; incarnation: number; revision: number;
  versions: Record<'text' | 'geometry' | 'style', number> & Partial<Record<Field, number>>;
  provenance: { createdBy: string; createdAt: string; updatedBy: string; updatedAt: string };
};
/** Custom names may be cleared to restore the automatic name. */
const validObjectName = (value: unknown): value is string => typeof value === 'string' && value.length <= 120 && value === value.trim() && !/[\p{Cc}]/u.test(value);
const objectTypes = { note: 'Note', text: 'Text', shape: 'Shape', image: 'Image', document: 'Document', group: 'Group', section: 'Section', stroke: 'Pen stroke', sticker: 'Sticker' };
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
function nextObjectNumber(board: Board): number {
  return Math.max(objectIds(board).length, ...board.objects.map(o => o.nameNumber ?? 0), ...board.history.flatMap(e => e.effects.map(f => (f.after.value as BoardObject | undefined)?.nameNumber ?? 0))) + 1;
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
export function objectName(board: Board, object: BoardObject): string {
  if (object.name) return object.name;
  const file = board.assets[String(object.content.assetId)];
  const text = (isAssetObjectType(object.type) && file ? file.name : object.content.text.trim().split(/[\r\n\u2028\u2029]/, 1).join('')).replace(/\s+/g, ' ').trim();
  if (text) return text.length > 40 ? text.slice(0, 39) + '\u2026' : text;
  const kind = object.type === 'shape' ? shapeKind(object).replace(/-/g, ' ') : objectTypeName(object.type);
  return `${kind.slice(0, 1).toUpperCase() + kind.slice(1)} ${object.nameNumber ?? objectIds(board).indexOf(object.id) + 1}`;
}
export type Handle = 'top' | 'right' | 'bottom' | 'left';
type Endpoint = { objectId: string; handle: Handle };
type ConnectionEnds = { source: Endpoint; target: Endpoint };
type ConnectionStyle = { stroke: string; arrow: 'none' | 'end' | 'both' };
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
export const REACTION_EMOJIS = ['👍', '❤️', '🙌', '😂', '👀'] as const;
export type ReactionEmoji = typeof REACTION_EMOJIS[number];
type Reaction = { emoji: ReactionEmoji; participantIds: string[] };

/** A message in a discussion. The authority stamps its author and time. `selection` lists the board objects selected when it was sent. */
export type Message = {
  id: string; text: string; mentions: string[]; selection?: string[]; replyTo?: string | undefined; reactions?: Reaction[];
  authorId: string; createdAt: string;
};
export type NewMessage = Pick<Message, 'id' | 'text' | 'mentions' | 'selection' | 'replyTo'>;
const MAX_MESSAGE_SELECTION = 100;
export const BOARD_DISCUSSION_ORIGIN = Object.freeze({ objectId: null, incarnation: 0, type: 'board' } as const);
/** A board-wide conversation or one that retains its origin object?s identity after removal. */
export type Discussion = {
  id: string; origin: { objectId: string; incarnation: number; type: string } | typeof BOARD_DISCUSSION_ORIGIN;
  createdBy: string; createdAt: string; messages: Message[];
  /** Who archived an object discussion and when; absent while it is active. */
  archived?: { by: string; at: string };
};
type NewDiscussion = { id: string; objectId: string | null; message: NewMessage };
export const MAX_MESSAGE_LENGTH = 10_000;
type Cell = { exists: boolean; value?: unknown };
type EffectValues = { before: Cell; after: Cell; beforeVersion: number };
/** Each history target carries only its own identity and field vocabulary. */
export type Effect = EffectValues & (
  | { target: 'title' }
  | { target: 'order' }
  | { target: 'object'; objectId: string; incarnation?: number }
  | { target: 'field'; objectId: string; field: Field; incarnation: number; reviewText?: true }
  | { target: 'connection'; connectionId: string; incarnation?: number }
  | { target: 'connection-field'; connectionId: string; field: ConnectionField; incarnation: number }
  | { target: 'asset'; assetId: string }
  | { target: 'discussion'; discussionId: string }
  | { target: 'message'; discussionId: string; messageId: string }
  | { target: 'reaction'; discussionId: string; messageId: string; participantId: string; emoji: ReactionEmoji }
  | { target: 'participant'; participantId: string; field?: 'icon' }
);
const effectListsAgree: [EffectTarget] extends [Effect['target']] ? [Effect['target']] extends [EffectTarget] ? true : never : never = true;
void effectListsAgree;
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
  format: 'frames-board'; version: 1; id: string; title: string;
  revision: number; orderRevision: number; createdAt: string; updatedAt: string; ownerId: string;
  participants: Record<string, Actor>; objects: BoardObject[]; order: string[];
  connections: Connection[]; assets: Record<string, Asset>; discussions: Discussion[]; tombstones: Record<string, number>;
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
  | { type: 'rename'; participantId: string; name: string }
  | { type: 'icon'; participantId: string; icon: string; ifFree?: true };
const commandListsAgree: [CommandType] extends [Command['type']] ? [Command['type']] extends [CommandType] ? true : never : never = true;
void commandListsAgree;
export const MAX_BOARD_TITLE_LENGTH = 120;
/** The last committed title write; older boards start at zero. */
export function titleVersion(board: Board): number {
  return board.history.findLast(entry => entry.effects.some(effect => effect.target === 'title'))?.revision ?? 0;
}
export type ChangeRequest = { id: string; commands: Command[]; revert?: number; expectedRevision?: number; taskId?: string | undefined; resolve?: Resolution };
const MAX_TEXT_LENGTH = 200_000;
const MAX_LABEL_LENGTH = 1_000;
const textLimitMessage = `Text exceeds the limit of ${MAX_TEXT_LENGTH.toLocaleString('en-US')} characters.`;
export class BoardError extends Error {
  status: number;
  /** The object, connector, discussion or file the rejected change was about. */
  id?: string;
  constructor(message: string, status = 400, id?: string) { super(message); this.status = status; if (id !== undefined) this.id = id; }
}
/** The board item a command changes or creates. */
function commandTarget(command: unknown): string | undefined {
  if (!record(command)) return;
  for (const key of ['objectId', 'connectionId', 'discussionId']) if (typeof command[key] === 'string') return command[key];
  for (const key of ['object', 'connection', 'discussion', 'asset']) {
    const item = command[key];
    if (record(item) && typeof item['id'] === 'string') return item['id'];
  }
}
function aboutCommand(error: unknown, command: unknown) {
  if (error instanceof BoardError && error.id === undefined) {
    const id = commandTarget(command);
    if (id !== undefined) error.id = id;
  }
  return error;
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
/** An object's geometry in canvas coordinates, adding the positions of the containers it sits in. */
export function canvasGeometry(board: Board, id: string): Geometry {
  const byId = new Map(board.objects.map(o => [o.id, o])), object = byId.get(id)!;
  let { x, y } = object.geometry;
  for (let parent = object.parent; parent;) {
    const container = byId.get(parent);
    if (!container) break;
    x += container.geometry.x; y += container.geometry.y; parent = container.parent;
  }
  return { ...object.geometry, x, y };
}
export const clone = <T,>(v: T): T => structuredClone(v);
function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
function record(v: unknown): v is Record<string, any> { return isRecord(v); }
function revision(v: unknown): v is number { return Number.isSafeInteger(v) && (v as number) >= 0; }
function date(v: unknown): v is string { return typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v; }
function geometry(v: unknown): v is Geometry {
  const { width, height } = OBJECT_SIZE_LIMITS;
  return record(v) && GEOMETRY_KEYS.every(k => typeof v[k] === 'number' && Number.isFinite(v[k])) &&
    Math.abs(v['x']) <= MAX_COORDINATE && Math.abs(v['y']) <= MAX_COORDINATE &&
    v['width'] >= width.min && v['width'] <= width.max && v['height'] >= height.min && v['height'] <= height.max &&
    v['rotation'] >= 0 && v['rotation'] < 360;
}
function style(v: unknown): v is ObjectStyle {
  return record(v) && PAINT_FIELDS.every(k => typeof v[k] === 'string' && PAINT_PATTERN.test(v[k]));
}
function stylePatch(v: unknown, current: ObjectStyle) {
  return record(v) && Object.keys(v).every(k => STYLE_FIELDS.includes(k)) &&
    (!Object.hasOwn(v, 'textStyle') || isTextStyle(v['textStyle'])) &&
    (!Object.hasOwn(v, 'textSize') || isTextSize(v['textSize'])) &&
    (!Object.hasOwn(v, 'textAlign') || isTextAlignment(v['textAlign'])) &&
    (!Object.hasOwn(v, 'textOpacity') || isTextOpacity(v['textOpacity'])) &&
    (!Object.hasOwn(v, 'strokePattern') || isStrokePattern(v['strokePattern'])) &&
    (!Object.hasOwn(v, 'strokeWidth') || isStrokeWidth(v['strokeWidth'])) &&
    (!Object.hasOwn(v, 'fillTransparency') || isFillTransparency(v['fillTransparency'])) && style({ ...current, ...v });
}
function strokePoints(v: unknown): v is StrokePoint[] {
  return Array.isArray(v) && v.length >= 2 && v.length <= MAX_STROKE_POINTS && v.every(point =>
    Array.isArray(point) && point.length === 2 && point.every(coordinate => typeof coordinate === 'number' && coordinate >= 0 && coordinate <= 1));
}
/** Whether `v` is a valid object to create, as a `create` command carries it. */
export function isNewObject(v: unknown): v is NewObject {
  return record(v) && (v['name'] === undefined || validObjectName(v['name'])) && (v['nameNumber'] === undefined || (revision(v['nameNumber']) && v['nameNumber'] > 0)) && id(v['id']) && typeof v['type'] === 'string' && v['type'].length > 0 && v['type'].length <= 80 &&
    record(v['content']) && typeof v['content']['text'] === 'string' && v['content']['text'].length <= MAX_TEXT_LENGTH &&
    (v['content']['crop'] === undefined || (v['type'] === 'image' && isImageCrop(v['content']['crop']))) && (v['type'] !== 'stroke' || strokePoints(v['content']['points'])) && geometry(v['geometry']) && style(v['style']) &&
    (v['parent'] === undefined || v['parent'] === null || id(v['parent']));
}
const handles = ['top', 'right', 'bottom', 'left'];
function endpoint(v: unknown): v is Endpoint { return record(v) && id(v['objectId']) && handles.includes(v['handle']); }
function ends(v: unknown): v is ConnectionEnds { return record(v) && endpoint(v['source']) && endpoint(v['target']) && v['source'].objectId !== v['target'].objectId; }
function connectionStyle(v: unknown): v is ConnectionStyle { return record(v) && typeof v['stroke'] === 'string' && CONNECTOR_PAINT_PATTERN.test(v['stroke']) && ['none', 'end', 'both'].includes(v['arrow']); }
function label(v: unknown): v is string { return typeof v === 'string' && v.length <= MAX_LABEL_LENGTH; }
/** Whether `v` is a valid connector to create, as a `connect` command carries it. */
export function isNewConnection(v: unknown): v is NewConnection { return record(v) && id(v['id']) && ends(v['ends']) && label(v['label']) && connectionStyle(v['style']); }
function newAsset(v: unknown): v is NewAsset {
  return record(v) && typeof v['id'] === 'string' && ASSET_ID_PATTERN.test(v['id']) && Object.hasOwn(ASSET_TYPES, v['mediaType']) &&
    Number.isSafeInteger(v['size']) && v['size'] >= (isDocumentType(v['mediaType']) ? 0 : 1) && v['size'] <= MAX_ASSET_BYTES && typeof v['name'] === 'string' && v['name'].length <= 255 &&
    (v['path'] === undefined || v['path'] === assetPath(v as NewAsset));
}
function fullAsset(key: string, v: unknown, b: Board): v is Asset {
  return record(v) && newAsset(v) && v.id === key && v.path === assetPath(v) && !/[\\/]/.test(v.name) && record(v.provenance) && id(v.provenance['createdBy']) && Object.hasOwn(b.participants, v.provenance['createdBy']) && date(v.provenance['createdAt']);
}
const messageLengthMessage = `Write a message of up to ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`;
const discussionIdentity = 'Invalid or reused discussion identity.';
function messageText(v: unknown): v is string { return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_MESSAGE_LENGTH; }
function mentions(v: unknown, b: Board): v is string[] {
  return Array.isArray(v) && v.length <= 100 && new Set(v).size === v.length && v.every(m => typeof m === 'string' && Object.hasOwn(b.participants, m));
}
// Board object IDs only, so a message can never point an agent at a host file.
function selection(v: unknown): v is string[] | undefined {
  return v === undefined || (Array.isArray(v) && v.length <= MAX_MESSAGE_SELECTION && new Set(v).size === v.length && v.every(id));
}
function checkNewMessage(v: unknown, b: Board): asserts v is NewMessage {
  if (!record(v) || !id(v['id'])) throw new BoardError(discussionIdentity);
  if (!messageText(v['text'])) throw new BoardError(messageLengthMessage);
  if (!mentions(v['mentions'], b)) throw new BoardError('Mentions must name a participant on this board.');
  if (v['replyTo'] !== undefined && !id(v['replyTo'])) throw new BoardError('Invalid reply message ID.');
  if (!selection(v['selection'])) throw new BoardError(`A message selection must list up to ${MAX_MESSAGE_SELECTION} board object IDs.`);
}
function reactionEmoji(value: unknown): value is ReactionEmoji {
  return REACTION_EMOJIS.some(emoji => emoji === value);
}
function validReactions(value: unknown, board: Board): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > REACTION_EMOJIS.length) return false;
  const seen = new Set<ReactionEmoji>();
  for (const reaction of value) {
    if (!record(reaction) || !reactionEmoji(reaction['emoji']) || seen.has(reaction['emoji']) ||
        !Array.isArray(reaction['participantIds']) || !reaction['participantIds'].length ||
        new Set(reaction['participantIds']).size !== reaction['participantIds'].length ||
        !reaction['participantIds'].every(actor => id(actor) && Object.hasOwn(board.participants, actor))) return false;
    seen.add(reaction['emoji']);
  }
  return true;
}
function fullMessage(v: unknown, b: Board): v is Message {
  return record(v) && id(v['id']) && messageText(v['text']) && mentions(v['mentions'], b) && selection(v['selection']) && validReactions(v['reactions'], b) && id(v['authorId']) && Object.hasOwn(b.participants, v['authorId']) && date(v['createdAt']);
}
function fullDiscussion(v: unknown, b: Board): v is Discussion {
  const earlier = new Set<string>();
  return record(v) && id(v['id']) && record(v['origin']) &&
    (v['origin']['objectId'] === null ? v['origin']['incarnation'] === BOARD_DISCUSSION_ORIGIN.incarnation && v['origin']['type'] === BOARD_DISCUSSION_ORIGIN.type
      : id(v['origin']['objectId']) && revision(v['origin']['incarnation']) && typeof v['origin']['type'] === 'string') &&
    id(v['createdBy']) && Object.hasOwn(b.participants, v['createdBy']) && date(v['createdAt']) &&
    (v['archived'] === undefined || (v['origin']['objectId'] !== null && record(v['archived']) && id(v['archived']['by']) && Object.hasOwn(b.participants, v['archived']['by']) && date(v['archived']['at']))) &&
    Array.isArray(v['messages']) && v['messages'].length > 0 && v['messages'].every(m => {
      if (!fullMessage(m, b) || (m.replyTo !== undefined && !earlier.has(m.replyTo))) return false;
      earlier.add(m.id);
      return true;
    });
}
/** A file name without any host folder, e.g. `C:\Users\me\a.png` becomes `a.png`. */
export const portableName = (name: string) => name.split(/[\\/]/).pop()!;
const imageMessage = 'An image must use an image registered on this board.';
const documentMessage = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';
export const MAX_DOCUMENT_IMAGES = 500;
const registered = (board: Pick<Board, 'assets'>, assetId: unknown, accepts: (mediaType: string) => boolean) => {
  const asset = typeof assetId === 'string' && Object.hasOwn(board.assets, assetId) ? board.assets[assetId] : undefined;
  return asset !== undefined && accepts(asset.mediaType);
};
/** Why an image or document does not use files registered on `board`, or undefined when it does or holds no files. */
export function unregisteredFile(board: Pick<Board, 'assets'>, o: Pick<BoardObject, 'type' | 'content'>): string | undefined {
  if (o.type === 'image' && !registered(board, o.content.assetId, isImageType)) return imageMessage;
  if (o.type !== 'document') return;
  const images = o.content.images;
  // An HTML document may omit the map; it names the pictures its markup shows like a Markdown document does.
  const html = registered(board, o.content.assetId, t => t === HTML_TYPE);
  if (html && images === undefined) return;
  if (!(html || registered(board, o.content.assetId, t => t === MARKDOWN_TYPE)) || !record(images) || Object.keys(images).length > MAX_DOCUMENT_IMAGES ||
    Object.entries(images).some(([path, assetId]) => path.length > 1000 || !registered(board, assetId, isImageType))) return documentMessage;
}
const unregisteredFiles = (board: Board) => board.objects.map(o => unregisteredFile(board, o)).find(Boolean);
function provenance(v: unknown, b: Board): boolean {
  return record(v) && id(v['createdBy']) && Object.hasOwn(b.participants, v['createdBy']) && id(v['updatedBy']) && Object.hasOwn(b.participants, v['updatedBy']) && date(v['createdAt']) && date(v['updatedAt']);
}
function clocks(v: Record<string, any>, b: Board, fields: readonly string[]): boolean {
  if (!revision(v['revision']) || !record(v['versions'])) return false;
  const last = v['revision'], versions = v['versions'];
  return last <= b.revision && revision(v['incarnation']) && v['incarnation'] <= last && fields.every(k => revision(versions[k]) && versions[k] <= last) && provenance(v['provenance'], b);
}
function fullConnection(v: unknown, b: Board): v is Connection { return isNewConnection(v) && clocks(v, b, CONNECTION_FIELDS); }
function optionalClock(v: BoardObject, field: Field): boolean { return v.versions[field] === undefined || (revision(v.versions[field]) && v.versions[field] <= v.revision); }
function fullObject(v: unknown, b: Board): v is BoardObject {
  return isNewObject(v) && clocks(v, b, ['text', 'geometry', 'style']) && optionalClock(v as BoardObject, 'parent') && optionalClock(v as BoardObject, 'name');
}
/** The identities each kind of history effect must carry. */
const EFFECT_IDS: Record<EffectTarget, readonly ('objectId' | 'connectionId' | 'discussionId' | 'messageId' | 'participantId')[]> = {
  title: [], order: [], asset: [], object: ['objectId'], field: ['objectId'], connection: ['connectionId'], 'connection-field': ['connectionId'],
  discussion: ['discussionId'], message: ['discussionId', 'messageId'], reaction: ['discussionId', 'messageId', 'participantId'], participant: ['participantId'],
};
function isEffectTarget(value: unknown): value is EffectTarget {
  return EFFECT_TARGETS.some(target => target === value);
}
/** Validate raw history before consumers narrow on its target. Unfamiliar fields stay on the saved record. */
function checkSavedEffect(effect: unknown, board: Board, entryRevision: number, actorKind: Actor['kind']): void {
  if (!record(effect) || !isEffectTarget(effect['target'])) throw new BoardError('Invalid structured history change.');
  const fields: readonly string[] = effect['target'] === 'connection-field' ? CONNECTION_FIELDS : OBJECT_FIELDS;
  if (EFFECT_IDS[effect['target']].some(key => !id(effect[key])) ||
      ((effect['target'] === 'participant' || effect['target'] === 'reaction') && !board.participants[effect['participantId']]) ||
      (effect['target'] === 'reaction' && !reactionEmoji(effect['emoji'])) ||
      (effect['target'] === 'asset' && (typeof effect['assetId'] !== 'string' || !ASSET_ID_PATTERN.test(effect['assetId']))) ||
      !record(effect['before']) || typeof effect['before']['exists'] !== 'boolean' || (effect['before']['exists'] && !Object.hasOwn(effect['before'], 'value')) ||
      !record(effect['after']) || typeof effect['after']['exists'] !== 'boolean' || (effect['after']['exists'] && !Object.hasOwn(effect['after'], 'value')) ||
      !revision(effect['beforeVersion']) || effect['beforeVersion'] > entryRevision ||
      ((effect['target'] === 'field' || effect['target'] === 'connection-field') &&
        (typeof effect['field'] !== 'string' || !fields.includes(effect['field']) || !revision(effect['incarnation'])))) {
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
  const b: unknown = JSON.parse(source);
  if (!record(b) || b['format'] !== 'frames-board' || b['version'] !== 1) throw new BoardError('Unsupported board format or version. Use a compatible FRAMES version.');
  if (!id(b['id']) || typeof b['title'] !== 'string' || !revision(b['revision']) || !revision(b['orderRevision']) || b['orderRevision'] > b['revision'] || !date(b['createdAt']) || !date(b['updatedAt']) || !id(b['ownerId']) || !record(b['participants']) || !record(b['assets']) || !record(b['extensions']) || !record(b['tombstones']) || !Array.isArray(b['connections']) || !Array.isArray(b['objects']) || !Array.isArray(b['order']) || !Array.isArray(b['history'])) throw new BoardError('The saved board has an invalid document structure.');
  // Boards saved before discussions existed have none.
  if (b['discussions'] === undefined) b['discussions'] = [];
  if (!Array.isArray(b['discussions'])) throw new BoardError('The saved board has an invalid document structure.');
  const board = b as Board;
  for (const [actorId, actor] of Object.entries(board.participants)) {
    if (!id(actorId) || !record(actor) || actor.id !== actorId || typeof actor.name !== 'string' || !actor.name || !['human', 'agent'].includes(actor.kind) || (actor.icon !== undefined && typeof actor.icon !== 'string')) throw new BoardError('Invalid participant attribution.');
  }
  if (!Object.hasOwn(board.participants, board.ownerId)) throw new BoardError('The board owner is missing.');
  const ids = new Set<string>();
  for (const object of board.objects) {
    if (!fullObject(object, board) || ids.has(object.id)) throw new BoardError('Invalid or duplicate board object.');
    ids.add(object.id);
  }
  for (const connection of board.connections) {
    if (!fullConnection(connection, board) || ids.has(connection.id)) throw new BoardError('Invalid or duplicate connector.');
    ids.add(connection.id);
  }
  if (danglingConnection(board)) throw new BoardError('A connector must join two objects on this board.');
  let hasBoardDiscussion = false;
  for (const discussion of board.discussions) {
    if (!fullDiscussion(discussion, board) || ids.has(discussion.id) || (discussion.origin.objectId === null && hasBoardDiscussion)) {
      throw new BoardError('Invalid or duplicate discussion.');
    }
    if (discussion.origin.objectId === null) hasBoardDiscussion = true;
    ids.add(discussion.id);
    for (const message of discussion.messages) { if (ids.has(message.id)) throw new BoardError('Invalid or duplicate discussion.'); ids.add(message.id); }
  }
  if (invalidParent(board)) throw new BoardError(parentMessage);
  for (const [key, asset] of Object.entries(board.assets)) if (!fullAsset(key, asset, board)) throw new BoardError('Invalid file asset reference.');
  for (const actor of Object.values(board.participants)) {
    const assetId = iconAssetId(actor.icon);
    if (!assetId) continue;
    const problem = iconAssetProblem(board.assets[assetId]);
    if (problem) throw new BoardError(problem);
  }
  const unregistered = unregisteredFiles(board);
  if (unregistered) throw new BoardError(unregistered);
  const objectIds = new Set(board.objects.map(o => o.id));
  if (board.order.length !== objectIds.size || new Set(board.order).size !== objectIds.size || board.order.some(v => !objectIds.has(v))) throw new BoardError('Object stacking order does not match the board.');
  for (const [objectId, removedAt] of Object.entries(board.tombstones)) {
    if (!id(objectId) || !revision(removedAt) || removedAt > board.revision || ids.has(objectId)) throw new BoardError('Invalid removed-object identity.');
  }
  const receipts = new Set<string>();
  for (const [index, entry] of board.history.entries()) {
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
  if (board.history.length !== board.revision) throw new BoardError('Board revision does not match its history.');
  return board;
}
const parentMessage = 'Objects can only be placed in an existing group or section.';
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
export const versionOf = (object: BoardObject, field: Field): number => object.versions[field] ?? object.incarnation;
function danglingConnection(board: Board): string | undefined {
  const ids = new Set(board.objects.map(o => o.id));
  return board.connections.find(c => !ids.has(c.ends.source.objectId) || !ids.has(c.ends.target.objectId))?.id;
}
export function createBoard(title: string, actor: Actor, now = new Date().toISOString(), boardId: string = crypto.randomUUID()): Board {
  return { format: 'frames-board', version: 1, id: boardId, title, revision: 0, orderRevision: 0, createdAt: now, updatedAt: now,
    ownerId: actor.id, participants: { [actor.id]: clone(actor) }, objects: [], order: [], connections: [], assets: {}, discussions: [], tombstones: {}, history: [], extensions: {} };
}
export const serializeBoard = (b: Board) => JSON.stringify(b, null, 2) + '\n';
export function valueAt(object: BoardObject, field: Field): unknown {
  if (field === 'name') return object.name ?? '';
  if (field === 'shape') return object.content.shape ?? shapeKind(object);
  if (field === 'crop') return object.content.crop ?? null;
  if (field === 'images') return object.content.images ?? {};
  if (inContent(field)) return object.content[field];
  return field === 'parent' ? object.parent ?? null : object[field];
}
/** JSON with stable object key order for comparisons and request receipts. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => record(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
export function setLocal(object: BoardObject, field: Field, value: unknown): BoardObject {
  if (inContent(field)) return { ...object, content: { ...object.content, [field]: value } };
  if (field === 'name') return { ...object, name: value as string };
  if (field === 'parent') return { ...object, parent: value as string | null };
  return { ...object, [field]: { ...object[field], ...(value as Record<string, unknown>) } };
}
export type CreatedMessage = { discussionId: string; message: Message };
export type ChangeResult = { board: Board; createdMessages: CreatedMessage[] };

/** Report newly saved messages; replaying a receipt creates none. */
export function applyRequestWithResult(...args: Parameters<typeof applyRequest>): ChangeResult {
  const board = applyRequest(...args);
  const entry = board.revision > args[0].revision ? board.history.at(-1) : undefined;
  const createdMessages: CreatedMessage[] = [];
  for (const effect of entry?.effects ?? []) {
    if ((effect.target !== 'discussion' && effect.target !== 'message') || effect.before.exists || !effect.after.exists) continue;
    const messageId = effect.target === 'message' ? effect.messageId
      : effect.target === 'discussion' ? (effect.after.value as Discussion).messages[0]?.id : undefined;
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
  if (request.revert !== undefined) {
    if (request.commands.length || (request.expectedRevision ?? request.revert) !== board.revision || !Number.isInteger(request.revert) || request.revert < 1 || request.revert > board.revision) throw new BoardError('The board changed since this action. Undo is unavailable.', 409);
    const original = board.history[request.revert - 1], pending: HistoryEntry[] = [];
    for (const entry of board.history.slice(request.revert)) {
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
  if (request.resolve !== undefined) checkResolution(board, request, actorId);
  const touched = new Set<string>(), creates = new Set<string>();
  const used = (v: string) => board.objects.some(o => o.id === v) || board.connections.some(c => c.id === v) || Object.hasOwn(board.tombstones, v) || creates.has(v) ||
    board.discussions.some(d => d.id === v || d.messages.some(m => m.id === v));
  let hasBoardDiscussion = board.discussions.some(d => d.origin.objectId === null);
  let current: unknown;
  try {
  for (const command of request.commands) {
    current = command;
    if (!record(command) || !(COMMAND_TYPES as readonly unknown[]).includes(command.type)) throw new BoardError('Unsupported board operation.');
    if (command.type === 'set-title') {
      if (typeof command.title !== 'string' || !command.title.trim() || command.title !== command.title.trim() || command.title.length > MAX_BOARD_TITLE_LENGTH || /[\p{Cc}]/u.test(command.title)) throw new BoardError('Enter a board name of up to 120 characters without line breaks.');
      if (command.expected !== titleVersion(board)) throw new BoardError('The board name changed. Reload before renaming it.', 409);
      if (touched.has('title')) throw new BoardError('A change names the board more than once.');
      touched.add('title'); continue;
    }
    if (command.type === 'rename') {
      if (command.participantId !== actorId) throw new BoardError('You can only change your own name.', 403);
      const problem = nameProblem(board, actorId, command.name);
      if (problem) throw new BoardError(problem);
      if (touched.has('rename')) throw new BoardError('A change renames you more than once.'); touched.add('rename'); continue;
    }
    if (command.type === 'icon') {
      if (command.participantId !== actorId) throw new BoardError('You can only change your own icon.', 403);
      const problem = iconProblem(board.participants, actorId, command.icon);
      if (problem && !(command.ifFree === true && isTaken(board.participants, command.icon, actorId))) throw new BoardError(problem);
      if (touched.has('icon')) throw new BoardError('A change sets your icon more than once.'); touched.add('icon'); continue;
    }
    if (command.type === 'discuss' || command.type === 'reply') {
      const message: unknown = command.type === 'discuss' ? (record(command.discussion) ? command.discussion.message : undefined) : command.message;
      checkNewMessage(message, board);
      if (used(message.id)) throw new BoardError(discussionIdentity);
      if (command.type === 'discuss') {
        const global = command.discussion.objectId === null;
        const createsDiscussion = !global || !hasBoardDiscussion;
        if (!id(command.discussion.id) || (createsDiscussion && (used(command.discussion.id) || command.discussion.id === message.id))) {
          throw new BoardError(discussionIdentity);
        }
        if (createsDiscussion) creates.add(command.discussion.id);
        if (global) hasBoardDiscussion = true;
      }
      creates.add(message.id); continue;
    }
    if (command.type === 'create') {
      if (record(command.object) && record(command.object.content) && typeof command.object.content.text === 'string' && command.object.content.text.length > MAX_TEXT_LENGTH) throw new BoardError(textLimitMessage);
      if (!isNewObject(command.object) || used(command.object.id)) throw new BoardError('Invalid or reused object identity.');
      creates.add(command.object.id); continue;
    }
    if (command.type === 'asset') {
      if (!newAsset(command.asset)) throw new BoardError(ASSET_TYPES_MESSAGE);
      continue;
    }
    if (command.type === 'connect') {
      if (!isNewConnection(command.connection) || used(command.connection.id)) throw new BoardError('Invalid or reused connector identity.');
      creates.add(command.connection.id); continue;
    }
    if (command.type === 'order') {
      if (!Array.isArray(command.order) || command.order.some(v => !id(v)) || command.expected !== board.orderRevision) throw new BoardError('The object order changed. Reload before changing layers.', 409);
      if (touched.has('order')) throw new BoardError('A change contains duplicate layer operations.'); touched.add('order'); continue;
    }
    if (command.type === 'set-connection' || command.type === 'disconnect') {
      const connection = board.connections.find(c => c.id === command.connectionId);
      if (!connection || command.incarnation !== connection.incarnation) throw new BoardError('This connector changed or was removed. Reload to get the current board.', 409);
      if (command.type === 'disconnect') {
        if (command.expected !== connection.revision) throw new BoardError('This connector has newer changes. Reload before removing it.', 409);
      } else {
        if (!(CONNECTION_FIELDS as readonly string[]).includes(command.field) || command.expected !== connection.versions[command.field]) throw new BoardError('This field has newer changes. Reload to keep them.', 409);
        if (!validConnectionField(connection, command.field, command.value)) throw new BoardError('Invalid connector change.');
      }
      const target = `${command.connectionId}:${command.type === 'set-connection' ? command.field : 'delete'}`;
      if (touched.has(target)) throw new BoardError('A change contains duplicate connector fields.'); touched.add(target);
      continue;
    }
    if (command.type === 'archive' || command.type === 'delete-discussion') {
      const discussion = board.discussions.find(d => d.id === command.discussionId);
      if (!discussion) throw new BoardError('This discussion is not on this board.', 409);
      if (discussion.origin.objectId === null) throw new BoardError('The board discussion stays open.');
      if (command.type === 'archive' && typeof command.archived !== 'boolean') throw new BoardError('Invalid discussion archive.');
      if (touched.has(discussion.id)) throw new BoardError('A change contains duplicate discussion operations.'); touched.add(discussion.id);
      continue;
    }
    if (command.type === 'react') {
      if (!id(command.messageId) || command.participantId !== actorId || !reactionEmoji(command.emoji) || typeof command.active !== 'boolean') {
        throw new BoardError('Invalid message reaction.');
      }
      continue;
    }
    if (command.type !== 'set' && command.type !== 'delete') return assertNever(command);
    const object = board.objects.find(o => o.id === command.objectId);
    if (!object || command.incarnation !== object.incarnation) throw new BoardError('This object changed or was removed. Reload to get the current board.', 409);
    if (command.type === 'delete') {
      if (command.expected !== object.revision) throw new BoardError('This object has newer changes. Reload before deleting it.', 409);
    } else {
      if (!(OBJECT_FIELDS as readonly string[]).includes(command.field) || command.expected !== versionOf(object, command.field)) {
        throw new BoardError(command.field === 'assetId' ? `${DOCUMENT_CONFLICT} Copy your draft before reloading.` : 'This field has newer changes. Reload to keep them.', 409);
      }
      if (command.field === 'name' && !validObjectName(command.value)) throw new BoardError('Names have up to 120 characters and no line breaks.');
      if (command.field === 'text') {
        if (typeof command.value !== 'string') throw new BoardError('Invalid object text.');
        if (command.value.length > MAX_TEXT_LENGTH) throw new BoardError(textLimitMessage);
      }
      if (command.field === 'assetId' && (!fieldsOf(object.type).includes('assetId') || typeof command.value !== 'string' || !ASSET_ID_PATTERN.test(command.value))) throw new BoardError(documentMessage);
      if (command.field === 'crop' && (object.type !== 'image' || !isImageCrop(command.value))) throw new BoardError('Invalid image crop.');
      if (command.field === 'shape' && (object.type !== 'shape' || !(SHAPE_KINDS as readonly unknown[]).includes(command.value))) throw new BoardError('Invalid shape outline.');
      if (command.field === 'images' && (object.type !== 'document' || !record(command.value))) throw new BoardError(documentMessage);
      if (command.field === 'parent' && command.value !== null && !id(command.value)) throw new BoardError(parentMessage);
      if (command.field === 'geometry' && (!record(command.value) || Object.keys(command.value).some(k => !(GEOMETRY_KEYS as readonly string[]).includes(k)) || !geometry({ ...object.geometry, ...command.value }))) throw new BoardError('Invalid object geometry.');
      if (command.field === 'style' && !stylePatch(command.value, object.style)) throw new BoardError('Invalid object style.');
    }
    const target = `${command.objectId}:${command.type === 'set' ? command.field : 'delete'}`;
    if (touched.has(target)) throw new BoardError('A change contains duplicate object fields.'); touched.add(target);
  }
  } catch (error) { throw aboutCommand(error, current); }
  const next = clone(board), revision = board.revision + 1;
  const entry: HistoryEntry = { id: request.id, revision, actorId, timestamp: now, kind: 'change', effects: [], ...agentChange, ...(request.resolve ? { resolution: clone(request.resolve) } : {}), ...(id(request.taskId) && board.participants[actorId].kind === 'agent' ? { taskId: request.taskId } : {}) };
  function order(order: string[]) {
    entry.effects.push({ target: 'order', before: { exists: true, value: clone(next.order) }, after: { exists: true, value: clone(order) }, beforeVersion: next.orderRevision });
    next.order = clone(order); next.orderRevision = revision;
  }
  const created = (v: Record<string, unknown>, fields: readonly string[]) => ({
    versions: { ...(record(v['versions']) ? clone(v['versions']) : {}), ...Object.fromEntries(fields.map(f => [f, revision])) },
    provenance: { ...(record(v['provenance']) ? clone(v['provenance']) : {}), createdBy: actorId, createdAt: now, updatedBy: actorId, updatedAt: now }
  });
  const stamp = (message: NewMessage): Message => ({ id: message.id, text: message.text, mentions: [...message.mentions], ...messageContext(message), authorId: actorId, createdAt: now });
  try {
  for (const command of request.commands) {
    current = command;
    if (command.type === 'create') {
      const fields = fieldsOf(command.object.type);
      const object = { ...clone(command.object), nameNumber: nextObjectNumber(next), incarnation: revision, revision, ...created(command.object, fields) } as BoardObject;
      entry.effects.push({ target: 'object', objectId: object.id, before: { exists: false }, after: { exists: true, value: clone(object) }, beforeVersion: 0 });
      next.objects.push(object); order([...next.order, object.id]);
    } else if (command.type === 'asset') {
      if (matchingAsset(next.assets, command.asset, 409)) continue;
      const { path: _, ...rest } = clone(command.asset);
      const asset: Asset = { ...rest, name: portableName(command.asset.name), path: assetPath(command.asset), provenance: { ...(record(rest.provenance) ? rest.provenance : {}), createdBy: actorId, createdAt: now } };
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
      discussion.messages.push(message);
    } else if (command.type === 'react') {
      const target = messageTarget(next, command.messageId);
      if (!target) throw new BoardError('This message is not on this board.');
      const before = hasReaction(target.message, command.emoji, actorId);
      if (before === command.active) continue;
      setReaction(target.message, command);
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
    } else if (command.type === 'set' || command.type === 'delete') {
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
    } else assertNever(command);
  }
  } catch (error) { throw aboutCommand(error, current); }
  const misplaced = invalidParent(next);
  if (misplaced) throw new BoardError(parentMessage, 400, misplaced);
  const unregistered = unregisteredFiles(next);
  if (unregistered) throw new BoardError(unregistered);
  const dangling = danglingConnection(next);
  if (dangling) throw new BoardError('Connectors must join two objects on this board. Remove a connector before removing its object.', 400, dangling);
  next.revision = revision; next.updatedAt = now; next.history.push(entry);
  return parseBoard(serializeBoard(next));
}
function validConnectionField(connection: Connection, field: ConnectionField, value: unknown): boolean {
  if (field === 'label') return label(value);
  if (!record(value)) return false;
  const allowed = field === 'ends' ? ['source', 'target'] : ['stroke', 'arrow'];
  if (Object.keys(value).some(k => !allowed.includes(k))) return false;
  const merged = setConnectionLocal(connection, field, value)[field];
  return field === 'ends' ? ends(merged) : connectionStyle(merged);
}
export function setConnectionLocal(connection: Connection, field: ConnectionField, value: unknown): Connection {
  if (field === 'label') return { ...connection, label: value as string };
  return { ...connection, [field]: { ...connection[field], ...(value as Record<string, unknown>) } };
}
// Only semantic fields cross this boundary; measurements/selection/React Flow
// internals cannot become persistent document state.
/** Every command type, and whether `diff` can emit it; a new type must be placed here deliberately. */
export const DIFF_EMITS = {
  'set-title': true, create: true, set: true, delete: true, order: true, asset: true, connect: true, 'set-connection': true, disconnect: true,
  discuss: true, reply: true, react: true, archive: true, 'delete-discussion': true, rename: true, icon: true,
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
  for (const object of local.objects) {
    const previous = base.objects.find(o => o.id === object.id);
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
  for (const connection of local.connections) {
    const previous = base.connections.find(c => c.id === connection.id);
    if (!previous) { commands.push({ type: 'connect', connection: clone(connection) }); continue; }
    for (const field of CONNECTION_FIELDS) {
      if (equal(previous[field], connection[field])) continue;
      const after = connection[field] as Record<string, unknown>;
      const value = field === 'label' ? connection.label : Object.fromEntries((field === 'ends' ? ['source', 'target'] : ['stroke', 'arrow']).map(k => [k, clone(after[k])]));
      commands.push({ type: 'set-connection', connectionId: connection.id, field, value, expected: previous.versions[field], incarnation: previous.incarnation });
    }
  }
  const natural = base.order.filter(v => ids.has(v)).concat(local.objects.filter(o => !base.objects.some(p => p.id === o.id)).map(o => o.id));
  if (!equal(natural, local.order)) commands.push({ type: 'order', order: clone(local.order), expected: base.orderRevision });
  // Start discussions while their objects still exist, before removal or after creation in the same draft.
  const draft = (m: Message): NewMessage => ({ id: m.id, text: m.text, mentions: clone(m.mentions), ...messageContext(m) });
  const early: Command[] = [], reactions: Command[] = [], saved = new Set(base.objects.map(o => o.id));
  for (const discussion of local.discussions) {
    const objectId = discussion.origin.objectId;
    const previous = base.discussions.find(d => objectId === null ? d.origin.objectId === null : d.id === discussion.id);
    if (objectId !== null && !previous && !saved.has(objectId) && !ids.has(objectId)) continue;
    const known = new Map(previous?.messages.map(m => [m.id, m]));
    const added = discussion.messages.filter(m => !known.has(m.id));
    for (const message of discussion.messages) {
      const old = known.get(message.id);
      if (equal(old?.reactions, message.reactions)) continue;
      for (const emoji of REACTION_EMOJIS) {
        const before = new Set(old?.reactions?.find(reaction => reaction.emoji === emoji)?.participantIds);
        const after = new Set(message.reactions?.find(reaction => reaction.emoji === emoji)?.participantIds);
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
    if (previous && !previous.archived !== !discussion.archived) reactions.push({ type: 'archive', discussionId: discussion.id, archived: !!discussion.archived });
    const target = previous || saved.has(objectId) ? early : commands;
    if (!previous && added.length) target.push({ type: 'discuss', discussion: { id: discussion.id, objectId, message: draft(added.shift()!) } });
    for (const message of added) target.push({ type: 'reply', discussionId: discussion.id, message: draft(message) });
  }
  const firstChange = commands.findIndex(c => c.type !== 'asset');
  commands.splice(firstChange < 0 ? commands.length : firstChange, 0, ...early);
  const kept = new Set(local.discussions.map(d => d.id));
  const deleted: Command[] = base.discussions.filter(d => d.origin.objectId !== null && !kept.has(d.id)).map(d => ({ type: 'delete-discussion', discussionId: d.id }));
  return [...commands, ...reactions, ...deleted];
}
/** A discussion without its messages, which history already holds one by one. */
function summary({ messages, ...discussion }: Discussion) { return { ...clone(discussion), messages: messages.length }; }
function messageTarget(board: Board, messageId: string) {
  for (const discussion of board.discussions) {
    const message = discussion.messages.find(m => m.id === messageId);
    if (message) return { discussion, message };
  }
}
export function hasReaction(message: Message, emoji: ReactionEmoji, participantId: string): boolean {
  return message.reactions?.some(reaction => reaction.emoji === emoji && reaction.participantIds.includes(participantId)) ?? false;
}
function setReaction(message: Message, { emoji, participantId, active }: Extract<Command, { type: 'react' }>) {
  const reactions = message.reactions ?? [];
  const existing = reactions.find(reaction => reaction.emoji === emoji);
  const participants = new Set(existing?.participantIds);
  if (active) participants.add(participantId); else participants.delete(participantId);
  if (existing && participants.size) existing.participantIds = [...participants];
  else if (existing) reactions.splice(reactions.indexOf(existing), 1);
  else if (active) reactions.push({ emoji, participantIds: [participantId] });
  if (reactions.length) message.reactions = reactions; else delete message.reactions;
}
/** The author of a message this browser has not saved yet: the host stamps the real one on save. */
export const PENDING_AUTHOR = '';
export const pendingMessage = (message: NewMessage, now = new Date().toISOString()): Message =>
  ({ id: message.id, text: message.text, mentions: clone(message.mentions), ...messageContext(message), authorId: PENDING_AUTHOR, createdAt: now });
function messageContext(message: Pick<Message, 'selection' | 'replyTo'>): Pick<Message, 'selection' | 'replyTo'> {
  return {
    ...(message.selection?.length ? { selection: [...message.selection] } : {}),
    ...(message.replyTo !== undefined ? { replyTo: message.replyTo } : {}),
  };
}
export function overlay(board: Board, commands: Command[]): Board {
  const local = clone(board);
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
    else if (c.type === 'delete-discussion') local.discussions = local.discussions.filter(d => d.id !== c.discussionId);
    else if (c.type === 'reply') local.discussions = local.discussions.map(d => d.id === c.discussionId ? { ...d, messages: [...d.messages, pendingMessage(c.message)] } : d);
    else if (c.type === 'set') local.objects = local.objects.map(o => o.id === c.objectId ? setLocal(o, c.field, c.value) : o);
    else assertNever(c);
  }
  return local;
}
