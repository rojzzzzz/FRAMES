export type Actor = { id: string; name: string; kind: 'human' | 'agent'; [key: string]: unknown };
export type Geometry = { x: number; y: number; width: number; height: number; rotation: number; [key: string]: unknown };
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
export type ObjectStyle = { fill: string; stroke: string; color: string; [key: string]: unknown };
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
export const OBJECT_FIELDS = ['name', 'text', 'geometry', 'style', 'parent', 'assetId', 'images', 'shape'] as const;
export type Field = (typeof OBJECT_FIELDS)[number];
/** Fields stored in an object's content. */
const CONTENT_FIELDS = ['text', 'assetId', 'images', 'shape'] as const;
/** The fields an object of `type` has. */
export const fieldsOf = (type: string): readonly Field[] => OBJECT_FIELDS.filter(field => {
  if (field === 'assetId') return type === 'document' || type === 'image';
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
export function shapeKind(object: { content: { [key: string]: unknown } }): ShapeKind {
  const kind = object.content.shape;
  return (SHAPE_KINDS as readonly unknown[]).includes(kind) ? kind as ShapeKind : 'rounded';
}
export type StrokePoint = [x: number, y: number];
export const MAX_STROKE_POINTS = 8192;
export type BoardObject = {
  id: string; type: string; name?: string; nameNumber?: number; content: { text: string; [key: string]: unknown };
  geometry: Geometry; style: ObjectStyle; parent?: string | null; incarnation: number; revision: number;
  versions: Record<'text' | 'geometry' | 'style', number> & Record<string, number>;
  provenance: { createdBy: string; createdAt: string; updatedBy: string; updatedAt: string; [key: string]: unknown };
  [key: string]: unknown;
};
/** Custom names may be cleared to restore the automatic name. */
export const validObjectName = (value: unknown): value is string => typeof value === 'string' && value.length <= 120 && value === value.trim() && !/[\p{Cc}]/u.test(value);
const objectTypes: Record<string, string> = { note: 'Note', text: 'Text', shape: 'Shape', image: 'Image', document: 'Document', group: 'Group', section: 'Section', stroke: 'Pen stroke', sticker: 'Sticker' };
function objectIds(board: Board): string[] {
  return [...new Set([...board.history.flatMap(e => e.effects.filter(f => f.target === 'object' && f.after.exists).map(f => f.objectId!)), ...board.objects.map(o => o.id)])];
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
  const text = ((object.type === 'image' || object.type === 'document') && file ? file.name : object.content.text.trim().split(/[\r\n\u2028\u2029]/, 1)[0]).replace(/\s+/g, ' ').trim();
  if (text) return text.length > 40 ? text.slice(0, 39) + '\u2026' : text;
  const kind = object.type === 'shape' ? shapeKind(object).replace(/-/g, ' ') : objectTypes[object.type] ?? 'Object';
  return `${kind[0].toUpperCase() + kind.slice(1)} ${object.nameNumber ?? objectIds(board).indexOf(object.id) + 1}`;
}
export type Handle = 'top' | 'right' | 'bottom' | 'left';
export type Endpoint = { objectId: string; handle: Handle; [key: string]: unknown };
export type ConnectionEnds = { source: Endpoint; target: Endpoint; [key: string]: unknown };
export type ConnectionStyle = { stroke: string; arrow: 'none' | 'end' | 'both'; [key: string]: unknown };
export type ConnectionField = 'ends' | 'label' | 'style';
export const CONNECTION_FIELDS = ['ends', 'label', 'style'] as const;
export type Connection = {
  id: string; ends: ConnectionEnds; label: string; style: ConnectionStyle; incarnation: number; revision: number;
  versions: Record<ConnectionField, number> & Record<string, number>;
  provenance: BoardObject['provenance'];
  [key: string]: unknown;
};
export type NewConnection = Pick<Connection, 'id' | 'ends' | 'label' | 'style'> & Record<string, unknown>;
export const MARKDOWN_TYPE = 'text/markdown';
export const HTML_TYPE = 'text/html';
export const ASSET_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', [MARKDOWN_TYPE]: 'md', [HTML_TYPE]: 'html' };
export const DOCUMENT_CONFLICT = 'This document has newer changes.';
export const isImageType = (mediaType: string) => mediaType.startsWith('image/') && Object.hasOwn(ASSET_TYPES, mediaType);
export const isDocumentType = (mediaType: string) => mediaType === MARKDOWN_TYPE || mediaType === HTML_TYPE;
export const ASSET_TYPES_MESSAGE = 'Add PNG, JPEG, GIF, WebP or SVG images, or Markdown or HTML documents, up to 25 MB.';
export const MAX_ASSET_BYTES = 25_000_000;
export type Asset = { id: string; mediaType: string; size: number; name: string; path: string; provenance: { createdBy: string; createdAt: string; [key: string]: unknown }; [key: string]: unknown };
export type NewAsset = Pick<Asset, 'id' | 'mediaType' | 'size' | 'name'> & Record<string, unknown>;
export const assetPath = (asset: Pick<Asset, 'id' | 'mediaType'>) => `assets/${asset.id}.${ASSET_TYPES[asset.mediaType]}`;
/** Identical bytes share a record and must agree on how those bytes are served. */
export function matchingAsset(assets: Record<string, Asset>, asset: NewAsset, conflictStatus = 400): Asset | undefined {
  const existing = assets[asset.id];
  if (existing && existing.mediaType !== asset.mediaType) throw new BoardError('These bytes are already on the board as a different file type.', conflictStatus);
  return existing;
}
/** A message in a discussion. The authority stamps its author and time. */
export type Message = { id: string; text: string; mentions: string[]; authorId: string; createdAt: string; [key: string]: unknown };
export type NewMessage = Pick<Message, 'id' | 'text' | 'mentions'> & Record<string, unknown>;
/** A conversation started from a board object. It keeps the object's identity, so it outlives the object. */
export type Discussion = {
  id: string; origin: { objectId: string; incarnation: number; type: string; [key: string]: unknown };
  createdBy: string; createdAt: string; messages: Message[]; [key: string]: unknown;
};
export type NewDiscussion = { id: string; objectId: string; message: NewMessage };
export const MAX_MESSAGE_LENGTH = 10_000;
export type Cell = { exists: boolean; value?: unknown };
export type Effect = {
  target: 'object' | 'field' | 'order' | 'connection' | 'connection-field' | 'asset' | 'discussion' | 'message' | 'participant'; objectId?: string; connectionId?: string; assetId?: string;
  discussionId?: string; messageId?: string; participantId?: string; field?: Field | ConnectionField;
  before: Cell; after: Cell; beforeVersion: number; incarnation?: number;
  [key: string]: unknown;
};
export type AgentConflict = {
  id: string; field: string; basedOn: number; changedAt: number; current: unknown; proposed: unknown;
  reason: 'changed' | 'removed' | 'incarnation'; expected?: number;
};
export type AgentChange = {
  basedOn: number; conflicts?: AgentConflict[];
  agentReceipt: { fingerprint: string; result: Record<string, unknown> };
};
/** A collaborator's decision on one conflicting field of an agent task, made against the field's revision `against`. */
export type Resolution = { taskId: string; revision: number; id: string; field: string; choice: 'keep' | 'apply'; against: number };
export type TaskUndo = { taskId: string; unresolved: { id: string; field: string }[] };
export type HistoryEntry = Partial<AgentChange> & {
  id: string; revision: number; actorId: string; timestamp: string; kind: 'change';
  effects: Effect[]; taskId?: string; resolution?: Resolution; taskUndo?: TaskUndo; [key: string]: unknown;
};
export type Board = {
  format: 'frames-board'; version: 1; id: string; title: string;
  revision: number; orderRevision: number; createdAt: string; updatedAt: string; ownerId: string;
  participants: Record<string, Actor>; objects: BoardObject[]; order: string[];
  connections: Connection[]; assets: Record<string, Asset>; discussions: Discussion[]; tombstones: Record<string, number>;
  history: HistoryEntry[]; extensions: Record<string, unknown>; [key: string]: unknown;
};
export type NewObject = Pick<BoardObject, 'id' | 'type' | 'content' | 'geometry' | 'style'> & Record<string, unknown>;
export type Command =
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
  | { type: 'rename'; participantId: string; name: string };
export const MAX_NAME_LENGTH = 40;
/** Why `name` cannot be what `participantId` is called on this board, or undefined when it can. */
export function nameProblem(board: Pick<Board, 'participants'>, participantId: string, name: unknown): string | undefined {
  if (typeof name !== 'string' || !name.trim()) return 'Enter a name.';
  if (name !== name.trim()) return 'Names cannot start or end with a space.';
  if (name.length > MAX_NAME_LENGTH || /[@\p{Cc}]/u.test(name)) return `Names have up to ${MAX_NAME_LENGTH} characters and no @ or line breaks.`;
  const taken = Object.values(board.participants).some(p => p.id !== participantId && p.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  return taken ? 'Someone on this board already has that name.' : undefined;
}
/** `participants` with `participantId` called `name`, adding them if they have not saved anything yet. */
export const withName = (participants: Record<string, Actor>, participantId: string, name: string): Record<string, Actor> =>
  ({ ...participants, [participantId]: { ...(participants[participantId] ?? { id: participantId, kind: 'human' }), name } });
/** Every name a participant has had on this board, current first. */
export function namesOf(board: Pick<Board, 'participants' | 'history'>, participantId: string): string[] {
  const names = [board.participants[participantId]?.name ?? ''];
  for (const entry of board.history) for (const e of entry.effects) {
    if (e.target === 'participant' && e.participantId === participantId && typeof e.before.value === 'string' && !names.includes(e.before.value)) names.push(e.before.value);
  }
  return names.filter(Boolean);
}
export type ChangeRequest = { id: string; commands: Command[]; revert?: number; expectedRevision?: number; undoTask?: string; taskId?: string; resolve?: Resolution };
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
    if (record(item) && typeof item.id === 'string') return item.id;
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
  for (let parent = object.parent; parent; parent = byId.get(parent)?.parent) { x += byId.get(parent)!.geometry.x; y += byId.get(parent)!.geometry.y; }
  return { ...object.geometry, x, y };
}
export const clone = <T,>(v: T): T => structuredClone(v);
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
function record(v: unknown): v is Record<string, any> { return !!v && typeof v === 'object' && !Array.isArray(v); }
function id(v: unknown): v is string { return typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v); }
function revision(v: unknown): v is number { return Number.isSafeInteger(v) && (v as number) >= 0; }
function date(v: unknown): v is string { return typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v; }
function geometry(v: unknown): v is Geometry {
  const { width, height } = OBJECT_SIZE_LIMITS;
  return record(v) && ['x', 'y', 'width', 'height', 'rotation'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k])) &&
    Math.abs(v.x) <= MAX_COORDINATE && Math.abs(v.y) <= MAX_COORDINATE &&
    v.width >= width.min && v.width <= width.max && v.height >= height.min && v.height <= height.max &&
    v.rotation >= 0 && v.rotation < 360;
}
function style(v: unknown): v is ObjectStyle {
  return record(v) && PAINT_FIELDS.every(k => typeof v[k] === 'string' && PAINT_PATTERN.test(v[k]));
}
function stylePatch(v: unknown, current: ObjectStyle) {
  return record(v) && Object.keys(v).every(k => STYLE_FIELDS.includes(k)) &&
    (!Object.hasOwn(v, 'textStyle') || isTextStyle(v.textStyle)) &&
    (!Object.hasOwn(v, 'textSize') || isTextSize(v.textSize)) &&
    (!Object.hasOwn(v, 'textAlign') || isTextAlignment(v.textAlign)) &&
    (!Object.hasOwn(v, 'textOpacity') || isTextOpacity(v.textOpacity)) &&
    (!Object.hasOwn(v, 'strokePattern') || isStrokePattern(v.strokePattern)) &&
    (!Object.hasOwn(v, 'strokeWidth') || isStrokeWidth(v.strokeWidth)) &&
    (!Object.hasOwn(v, 'fillTransparency') || isFillTransparency(v.fillTransparency)) && style({ ...current, ...v });
}
function strokePoints(v: unknown): v is StrokePoint[] {
  return Array.isArray(v) && v.length >= 2 && v.length <= MAX_STROKE_POINTS && v.every(point =>
    Array.isArray(point) && point.length === 2 && point.every(coordinate => typeof coordinate === 'number' && coordinate >= 0 && coordinate <= 1));
}
/** Whether `v` is a valid object to create, as a `create` command carries it. */
export function isNewObject(v: unknown): v is NewObject {
  return record(v) && (v.name === undefined || validObjectName(v.name)) && (v.nameNumber === undefined || (revision(v.nameNumber) && v.nameNumber > 0)) && id(v.id) && typeof v.type === 'string' && v.type.length > 0 && v.type.length <= 80 &&
    record(v.content) && typeof v.content.text === 'string' && v.content.text.length <= MAX_TEXT_LENGTH &&
    (v.type !== 'stroke' || strokePoints(v.content.points)) && geometry(v.geometry) && style(v.style) &&
    (v.parent === undefined || v.parent === null || id(v.parent));
}
const handles = ['top', 'right', 'bottom', 'left'];
function endpoint(v: unknown): v is Endpoint { return record(v) && id(v.objectId) && handles.includes(v.handle); }
function ends(v: unknown): v is ConnectionEnds { return record(v) && endpoint(v.source) && endpoint(v.target) && v.source.objectId !== v.target.objectId; }
function connectionStyle(v: unknown): v is ConnectionStyle { return record(v) && typeof v.stroke === 'string' && CONNECTOR_PAINT_PATTERN.test(v.stroke) && ['none', 'end', 'both'].includes(v.arrow); }
function label(v: unknown): v is string { return typeof v === 'string' && v.length <= MAX_LABEL_LENGTH; }
/** Whether `v` is a valid connector to create, as a `connect` command carries it. */
export function isNewConnection(v: unknown): v is NewConnection { return record(v) && id(v.id) && ends(v.ends) && label(v.label) && connectionStyle(v.style); }
function newAsset(v: unknown): v is NewAsset {
  return record(v) && typeof v.id === 'string' && /^[0-9a-f]{64}$/.test(v.id) && Object.hasOwn(ASSET_TYPES, v.mediaType) &&
    Number.isSafeInteger(v.size) && v.size >= (isDocumentType(v.mediaType) ? 0 : 1) && v.size <= MAX_ASSET_BYTES && typeof v.name === 'string' && v.name.length <= 255 &&
    (v.path === undefined || v.path === assetPath(v as NewAsset));
}
function fullAsset(key: string, v: unknown, b: Board): v is Asset {
  return newAsset(v) && v.id === key && v.path === assetPath(v) && !/[\\/]/.test(v.name) && record(v.provenance) && id(v.provenance.createdBy) && Object.hasOwn(b.participants, v.provenance.createdBy) && date(v.provenance.createdAt);
}
const messageLengthMessage = `Write a message of up to ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`;
const discussionIdentity = 'Invalid or reused discussion identity.';
function messageText(v: unknown): v is string { return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_MESSAGE_LENGTH; }
function mentions(v: unknown, b: Board): v is string[] {
  return Array.isArray(v) && v.length <= 100 && new Set(v).size === v.length && v.every(m => typeof m === 'string' && Object.hasOwn(b.participants, m));
}
function checkNewMessage(v: unknown, b: Board): asserts v is NewMessage {
  if (!record(v) || !id(v.id)) throw new BoardError(discussionIdentity);
  if (!messageText(v.text)) throw new BoardError(messageLengthMessage);
  if (!mentions(v.mentions, b)) throw new BoardError('Mentions must name a participant on this board.');
}
function fullMessage(v: unknown, b: Board): v is Message {
  return record(v) && id(v.id) && messageText(v.text) && mentions(v.mentions, b) && id(v.authorId) && Object.hasOwn(b.participants, v.authorId) && date(v.createdAt);
}
function fullDiscussion(v: unknown, b: Board): v is Discussion {
  return record(v) && id(v.id) && record(v.origin) && id(v.origin.objectId) && revision(v.origin.incarnation) && typeof v.origin.type === 'string' &&
    id(v.createdBy) && Object.hasOwn(b.participants, v.createdBy) && date(v.createdAt) &&
    Array.isArray(v.messages) && v.messages.length > 0 && v.messages.every(m => fullMessage(m, b));
}
/** A file name without any host folder, e.g. `C:\Users\me\a.png` becomes `a.png`. */
export const portableName = (name: string) => name.split(/[\\/]/).pop()!;
const imageMessage = 'An image must use an image registered on this board.';
const documentMessage = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';
const MAX_DOCUMENT_IMAGES = 500;
const registered = (board: Pick<Board, 'assets'>, assetId: unknown, accepts: (mediaType: string) => boolean) =>
  typeof assetId === 'string' && Object.hasOwn(board.assets, assetId) && accepts(board.assets[assetId].mediaType);
/** Why an image or document does not use files registered on `board`, or undefined when it does or holds no files. */
export function unregisteredFile(board: Pick<Board, 'assets'>, o: Pick<BoardObject, 'type' | 'content'>): string | undefined {
  if (o.type === 'image' && !registered(board, o.content.assetId, isImageType)) return imageMessage;
  if (o.type !== 'document') return;
  const images = o.content.images;
  if (registered(board, o.content.assetId, t => t === HTML_TYPE)) {
    return images === undefined || (record(images) && Object.keys(images).length === 0) ? undefined : documentMessage;
  }
  if (!registered(board, o.content.assetId, t => t === MARKDOWN_TYPE) || !record(images) || Object.keys(images).length > MAX_DOCUMENT_IMAGES ||
    Object.entries(images).some(([path, assetId]) => path.length > 1000 || !registered(board, assetId, isImageType))) return documentMessage;
}
const unregisteredFiles = (board: Board) => board.objects.map(o => unregisteredFile(board, o)).find(Boolean);
function provenance(v: unknown, b: Board): boolean {
  return record(v) && id(v.createdBy) && Object.hasOwn(b.participants, v.createdBy) && id(v.updatedBy) && Object.hasOwn(b.participants, v.updatedBy) && date(v.createdAt) && date(v.updatedAt);
}
function clocks(v: Record<string, any>, b: Board, fields: readonly string[]): boolean {
  if (!revision(v.revision) || !record(v.versions)) return false;
  const last = v.revision, versions = v.versions;
  return last <= b.revision && revision(v.incarnation) && v.incarnation <= last && fields.every(k => revision(versions[k]) && versions[k] <= last) && provenance(v.provenance, b);
}
function fullConnection(v: unknown, b: Board): v is Connection { return isNewConnection(v) && clocks(v, b, CONNECTION_FIELDS); }
function optionalClock(v: BoardObject, field: string): boolean { return v.versions[field] === undefined || (revision(v.versions[field]) && v.versions[field] <= v.revision); }
function fullObject(v: unknown, b: Board): v is BoardObject {
  return isNewObject(v) && clocks(v, b, ['text', 'geometry', 'style']) && optionalClock(v as BoardObject, 'parent') && optionalClock(v as BoardObject, 'name');
}
export function parseBoard(source: string): Board {
  const b: unknown = JSON.parse(source);
  if (!record(b) || b.format !== 'frames-board' || b.version !== 1) throw new BoardError('Unsupported board format or version. Use a compatible FRAMES version.');
  if (!id(b.id) || typeof b.title !== 'string' || !revision(b.revision) || !revision(b.orderRevision) || b.orderRevision > b.revision || !date(b.createdAt) || !date(b.updatedAt) || !id(b.ownerId) || !record(b.participants) || !record(b.assets) || !record(b.extensions) || !record(b.tombstones) || !Array.isArray(b.connections) || !Array.isArray(b.objects) || !Array.isArray(b.order) || !Array.isArray(b.history)) throw new BoardError('The saved board has an invalid document structure.');
  // Boards saved before discussions existed have none.
  if (b.discussions === undefined) b.discussions = [];
  if (!Array.isArray(b.discussions)) throw new BoardError('The saved board has an invalid document structure.');
  const board = b as Board;
  for (const [actorId, actor] of Object.entries(board.participants)) {
    if (!id(actorId) || !record(actor) || actor.id !== actorId || typeof actor.name !== 'string' || !actor.name || !['human', 'agent'].includes(actor.kind)) throw new BoardError('Invalid participant attribution.');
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
  for (const discussion of board.discussions) {
    if (!fullDiscussion(discussion, board) || ids.has(discussion.id)) throw new BoardError('Invalid or duplicate discussion.');
    ids.add(discussion.id);
    for (const message of discussion.messages) { if (ids.has(message.id)) throw new BoardError('Invalid or duplicate discussion.'); ids.add(message.id); }
  }
  if (invalidParent(board)) throw new BoardError(parentMessage);
  for (const [key, asset] of Object.entries(board.assets)) if (!fullAsset(key, asset, board)) throw new BoardError('Invalid file asset reference.');
  const unregistered = unregisteredFiles(board);
  if (unregistered) throw new BoardError(unregistered);
  const objectIds = new Set(board.objects.map(o => o.id));
  if (board.order.length !== objectIds.size || new Set(board.order).size !== objectIds.size || board.order.some(v => !objectIds.has(v))) throw new BoardError('Object stacking order does not match the board.');
  for (const [objectId, removedAt] of Object.entries(board.tombstones)) {
    if (!id(objectId) || !revision(removedAt) || removedAt > board.revision || ids.has(objectId)) throw new BoardError('Invalid removed-object identity.');
  }
  const receipts = new Set<string>(), undoneTasks = new Set<string>(), changedTasks = new Set<string>();
  for (const [index, entry] of board.history.entries()) {
    if (!record(entry) || !id(entry.id) || receipts.has(entry.id) || entry.revision !== index + 1 || entry.kind !== 'change' || !id(entry.actorId) || !board.participants[entry.actorId] || !date(entry.timestamp) || !Array.isArray(entry.effects)) throw new BoardError('Invalid attributed board history.');
    receipts.add(entry.id);
    if (entry.basedOn !== undefined && (!revision(entry.basedOn) || entry.basedOn >= entry.revision ||
        board.participants[entry.actorId].kind !== 'agent' || !record(entry.agentReceipt) ||
        typeof entry.agentReceipt.fingerprint !== 'string' || !record(entry.agentReceipt.result))) throw new BoardError('Invalid agent history receipt.');
    if (entry.conflicts !== undefined && (!revision(entry.basedOn) || !Array.isArray(entry.conflicts) ||
        !entry.conflicts.length || !entry.conflicts.every(conflict => record(conflict) && id(conflict.id) &&
          typeof conflict.field === 'string' && conflict.basedOn === entry.basedOn &&
          revision(conflict.changedAt) && conflict.changedAt < entry.revision &&
          ['changed', 'removed', 'incarnation'].includes(conflict.reason) &&
          Object.hasOwn(conflict, 'current') && Object.hasOwn(conflict, 'proposed') &&
          (conflict.expected === undefined || revision(conflict.expected))))) throw new BoardError('Invalid agent history conflict.');
    if (entry.resolution !== undefined) {
      const decision = entry.resolution, origin = record(decision) && revision(decision.revision) && decision.revision < entry.revision ? board.history[decision.revision - 1] : undefined;
      if (!origin || board.participants[entry.actorId].kind !== 'human' || !id(decision.taskId) || origin.taskId !== decision.taskId || !['keep', 'apply'].includes(decision.choice) ||
        !revision(decision.against) || !origin.conflicts?.some(c => c.id === decision.id && c.field === decision.field) ||
        board.history.slice(0, index).some(e => e.resolution && sameDecision(e.resolution, decision))) throw new BoardError('Invalid decision on an agent change.');
    }
    if (entry.taskUndo !== undefined) {
      const undo = entry.taskUndo;
      if (!record(undo) || !id(undo.taskId) || undoneTasks.has(undo.taskId) || !changedTasks.has(undo.taskId) ||
          board.participants[entry.actorId].kind !== 'human' || !Array.isArray(undo.unresolved) ||
          !undo.unresolved.every(target => record(target) && id(target.id) && typeof target.field === 'string')) {
        throw new BoardError('Invalid agent task undo history.');
      }
      undoneTasks.add(undo.taskId);
    }
    for (const effect of entry.effects) {
      const fields: readonly string[] = record(effect) && effect.target === 'connection-field' ? CONNECTION_FIELDS : OBJECT_FIELDS;
      if (!record(effect) || !['object', 'field', 'order', 'connection', 'connection-field', 'asset', 'discussion', 'message', 'participant'].includes(effect.target) || (effect.target === 'participant' && (!id(effect.participantId) || !board.participants[effect.participantId])) || (['discussion', 'message'].includes(effect.target) && !id(effect.discussionId)) || (effect.target === 'message' && !id(effect.messageId)) || (effect.target === 'asset' && (typeof effect.assetId !== 'string' || !/^[0-9a-f]{64}$/.test(effect.assetId))) || !record(effect.before) || typeof effect.before.exists !== 'boolean' || (effect.before.exists && !Object.hasOwn(effect.before, 'value')) || !record(effect.after) || typeof effect.after.exists !== 'boolean' || (effect.after.exists && !Object.hasOwn(effect.after, 'value')) || !revision(effect.beforeVersion) || effect.beforeVersion > entry.revision || (['object', 'field'].includes(effect.target) && !id(effect.objectId)) || (effect.target.startsWith('connection') && !id(effect.connectionId)) || (effect.target.endsWith('field') && (typeof effect.field !== 'string' || !fields.includes(effect.field)))) throw new BoardError('Invalid structured history change.');
    }
    if (entry.taskId && board.participants[entry.actorId].kind === 'agent' && hasTaskChanges(entry)) changedTasks.add(entry.taskId);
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
  if (field === 'images') return object.content.images ?? {};
  if (inContent(field)) return object.content[field];
  return field === 'parent' ? object.parent ?? null : object[field];
}
/** Where a conflicting field stands now: whether its target exists, the revision it last changed at, and its value. */
export function conflictTarget(board: Board, conflict: Pick<AgentConflict, 'id' | 'field'>): {
  exists: boolean; version: number; value: unknown; command?: 'set' | 'set-connection'; incarnation?: number;
} {
  if (conflict.id === board.id && conflict.field === 'order') return { exists: true, version: board.orderRevision, value: board.order };
  const object = board.objects.find(o => o.id === conflict.id);
  if (object && conflict.field === 'object') return { exists: true, version: object.revision, value: object };
  if (object && (OBJECT_FIELDS as readonly string[]).includes(conflict.field)) {
    const field = conflict.field as Field;
    return { exists: true, version: versionOf(object, field), value: valueAt(object, field), command: 'set', incarnation: object.incarnation };
  }
  const connection = board.connections.find(c => c.id === conflict.id);
  if (connection && conflict.field === 'connector') return { exists: true, version: connection.revision, value: connection };
  if (connection && (CONNECTION_FIELDS as readonly string[]).includes(conflict.field)) {
    const field = conflict.field as ConnectionField;
    return { exists: true, version: connection.versions[field], value: connection[field], command: 'set-connection', incarnation: connection.incarnation };
  }
  return { exists: false, version: Object.hasOwn(board.tombstones, conflict.id) ? board.tombstones[conflict.id] : 0, value: null };
}
const sameDecision = (a: Resolution, b: Pick<Resolution, 'revision' | 'id' | 'field'>) => a.revision === b.revision && a.id === b.id && a.field === b.field;
/** The saved decision on one conflict of the agent entry at `revision`, if a collaborator made one. */
export const decisionOn = (board: Pick<Board, 'history'>, conflict: Pick<Resolution, 'revision' | 'id' | 'field'>) =>
  board.history.find(entry => entry.resolution && sameDecision(entry.resolution, conflict));
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => record(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
function checkResolution(board: Board, request: ChangeRequest, actorId: string) {
  const decision = request.resolve;
  if (!record(decision) || !id(decision.taskId) || !revision(decision.revision) || !id(decision.id) || typeof decision.field !== 'string' ||
    !['keep', 'apply'].includes(decision.choice) || !revision(decision.against) || board.participants[actorId].kind !== 'human') throw new BoardError('Invalid decision on an agent change.');
  const entry = board.history[decision.revision - 1];
  const conflict = entry?.taskId === decision.taskId ? entry.conflicts?.find(c => c.id === decision.id && c.field === decision.field) : undefined;
  if (!conflict) throw new BoardError('This agent change is not waiting for a decision.', 409);
  if (decisionOn(board, decision)) throw new BoardError('Someone already decided on this agent change.', 409);
  const target = conflictTarget(board, conflict);
  if (target.version !== decision.against) throw new BoardError('This field changed again. Compare and choose again.', 409);
  const [command, ...rest] = request.commands;
  if (decision.choice === 'keep' ? command !== undefined : rest.length || !target.command || conflict.reason !== 'changed' || command?.type !== target.command ||
    (command.type === 'set' ? command.objectId : command.type === 'set-connection' ? command.connectionId : undefined) !== conflict.id ||
    (command.type === 'set' || command.type === 'set-connection' ? command.field : undefined) !== conflict.field ||
    canonical((command as { value: unknown }).value) !== canonical(conflict.proposed)) throw new BoardError('A decision applies only the agent’s proposed value.');
}
export function setLocal(object: BoardObject, field: Field, value: unknown): BoardObject {
  if (inContent(field)) return { ...object, content: { ...object.content, [field]: value } };
  if (field === 'name') return { ...object, name: value as string };
  if (field === 'parent') return { ...object, parent: value as string | null };
  return { ...object, [field]: { ...object[field], ...(value as Record<string, unknown>) } };
}
/** Apply an inverse to the working board and stamp it with the compensating revision. */
function reverseEffect(next: Board, effect: Effect, revision: number, actorId: string, now: string): Effect {
  const reversed = { ...clone(effect), before: clone(effect.after), after: clone(effect.before), beforeVersion: revision - 1 };
  if (effect.target === 'order') {
    reversed.before = { exists: true, value: clone(next.order) }; reversed.beforeVersion = next.orderRevision;
    next.order = clone(effect.before.value as string[]); next.orderRevision = revision;
  } else if (effect.target === 'object') {
    const key = effect.objectId!, current = next.objects.find(o => o.id === key);
    reversed.before = current ? { exists: true, value: clone(current) } : { exists: false };
    reversed.beforeVersion = current?.revision ?? next.tombstones[key] ?? 0;
    if (current) reversed.incarnation = current.incarnation;
    next.objects = next.objects.filter(o => o.id !== key);
    if (effect.before.exists) {
      const restored = clone(effect.before.value as BoardObject);
      restored.revision = revision;
      restored.versions = { ...restored.versions, ...Object.fromEntries(fieldsOf(restored.type).map(field => [field, revision])) } as BoardObject['versions'];
      restored.provenance = { ...restored.provenance, updatedBy: actorId, updatedAt: now };
      next.objects.push(restored); delete next.tombstones[key]; reversed.after = { exists: true, value: clone(restored) };
    } else next.tombstones[key] = revision;
  } else if (effect.target === 'connection') {
    const key = effect.connectionId!, current = next.connections.find(c => c.id === key);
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
    const field = effect.field as Field, value = clone(effect.before.value);
    reversed.before = { exists: true, value: clone(valueAt(object, field)) }; reversed.beforeVersion = versionOf(object, field);
    if (inContent(field)) object.content = { ...object.content, [field]: value };
    else if (field === 'parent') object.parent = value as string | null;
    else Object.assign(object, { [field]: value });
    object.revision = revision; object.versions = { ...object.versions, [field]: revision };
    object.provenance = { ...object.provenance, updatedBy: actorId, updatedAt: now };
  } else if (effect.target === 'connection-field') {
    const connection = next.connections.find(c => c.id === effect.connectionId);
    if (!connection) throw new BoardError('The connector is no longer available.', 409);
    const field = effect.field as ConnectionField;
    reversed.before = { exists: true, value: clone(connection[field]) }; reversed.beforeVersion = connection.versions[field];
    Object.assign(connection, { [field]: clone(effect.before.value) });
    connection.revision = revision; connection.versions = { ...connection.versions, [field]: revision };
    connection.provenance = { ...connection.provenance, updatedBy: actorId, updatedAt: now };
  }
  return reversed;
}
const undoableTargets = ['object', 'field', 'order', 'connection', 'connection-field'];
const relatedFields: Partial<Record<string, Field>> = { parent: 'geometry', geometry: 'parent', assetId: 'images', images: 'assetId' };
export const taskUndoOf = (board: Board, taskId: string) => board.history.find(entry => entry.taskUndo?.taskId === taskId)?.taskUndo;
export const hasTaskChanges = (entry: HistoryEntry) => entry.effects.some(effect => undoableTargets.includes(effect.target));

function undoAgentTask(board: Board, requestId: string, taskId: string, actorId: string, now: string): Board {
  if (taskUndoOf(board, taskId)) return board;
  const entries = board.history.filter(entry => entry.taskId === taskId && board.participants[entry.actorId].kind === 'agent');
  if (!entries.some(hasTaskChanges)) throw new BoardError('This agent task has no board changes to undo.', 409);

  const changes = entries.slice().reverse().flatMap(entry => entry.effects.map((effect, index) => ({
    effect, revision: entry.revision, following: entry.effects[index + 1],
    paired: effect.objectId && effect.field && relatedFields[effect.field]
      ? entry.effects.find(other => other.objectId === effect.objectId && other.field === relatedFields[effect.field!])
      : undefined,
  })).reverse().filter(({ effect }) => undoableTargets.includes(effect.target)));
  const blocked = new Set<Effect>();
  const revision = board.revision + 1;
  const reorder = (effect: Effect) => {
    if (effect.target !== 'order') return false;
    const before = effect.before.value as string[], after = effect.after.value as string[];
    if (equal(before, after)) return true;
    const beforeIds = new Set(before), afterIds = new Set(after);
    return !equal(before.filter(key => afterIds.has(key)), after.filter(key => beforeIds.has(key)));
  };
  // Membership changes have independent object ownership. Only a newer layer change blocks undoing a reorder.
  const foreignLayers = board.history.flatMap(entry => entry.taskId === taskId ? [] :
    entry.effects.filter(reorder).map(effect => ({ effect, revision: entry.revision })));
  const foreignOrder = foreignLayers.at(-1)?.revision ?? 0;
  const changedLayer = (key: string, createdAt: number) => foreignLayers.some(({ effect, revision }) => {
    if (revision <= createdAt) return false;
    const before = effect.before.value as string[], after = effect.after.value as string[];
    const oldIndex = before.indexOf(key), newIndex = after.indexOf(key);
    if (oldIndex < 0 || newIndex < 0) return false;
    const present = new Set(after), nowBehind = new Set(after.slice(0, newIndex));
    return before.some((id, index) => present.has(id) && nowBehind.has(id) !== (index < oldIndex));
  });

  // Related changes can occur in either order in a batch. Stage all inverses before checking dependencies.
  // If a retained relationship would become invalid, omit one inverse that changed it and stage again.
  for (;;) {
    const next = { ...board, ...clone({
      objects: board.objects, connections: board.connections, order: board.order, tombstones: board.tombstones,
    }) };
    const effects: Effect[] = [], applied: Effect[] = [];
    const unresolved = new Map<string, TaskUndo['unresolved'][number]>();
    const logical = new Map<string, Record<string, number>>();
    for (const change of changes) {
      const { effect, following, paired } = change;
      const key = effect.objectId ?? effect.connectionId ?? 'board';
      const field = effect.field ?? effect.target;
      const skip = () => unresolved.set(key + '/' + field, { id: key, field });
      if (blocked.has(effect) || (paired && blocked.has(paired))) { skip(); continue; }

      if (effect.target === 'order') {
        if (!reorder(effect)) continue;
        if (foreignOrder > change.revision) { skip(); continue; }
        const previous = effect.before.value as string[];
        const present = new Set(next.order), moved = new Set(previous);
        const ordered = previous.filter(id => present.has(id));
        let index = 0;
        const order = next.order.map(id => moved.has(id) ? ordered[index++] : id);
        if (!equal(order, next.order)) effects.push(reverseEffect(next, { ...effect, before: { exists: true, value: order } }, revision, actorId, now));
        continue;
      }

      const item = effect.objectId ? next.objects.find(o => o.id === key) : next.connections.find(c => c.id === key);
      const clocks = logical.get(key) ?? item?.versions;
      if (effect.field) {
        if (!item || item.incarnation !== effect.incarnation || (clocks?.[field] ?? item.incarnation) !== change.revision) { skip(); continue; }
        // Geometry depends on its parent, and document image mappings depend on the file.
        const related = relatedFields[field];
        if ((related && (clocks?.[related] ?? 0) > change.revision) ||
            (paired && !applied.includes(paired) && clocks?.[paired.field!] !== change.revision)) { skip(); continue; }
        logical.set(key, { ...clocks, [field]: effect.beforeVersion });
      } else if (effect.after.exists) {
        const created = effect.after.value as BoardObject | Connection;
        if (!item || item.incarnation !== created.incarnation || Object.values(clocks ?? {}).some(clock => clock > change.revision) ||
            (effect.target === 'object' && changedLayer(key, change.revision)) ||
            next.discussions.some(d => d.origin.objectId === key && d.origin.incarnation === item.incarnation)) { skip(); continue; }
        logical.delete(key);
      } else {
        if (item || next.tombstones[key] !== change.revision) { skip(); continue; }
        logical.set(key, (effect.before.value as BoardObject | Connection).versions);
      }

      effects.push(reverseEffect(next, effect, revision, actorId, now));
      applied.push(effect);
      if (effect.target === 'object') {
        const order = next.order.filter(id => id !== key);
        if (effect.before.exists) {
          const previous = following?.target === 'order' ? following.before.value as string[] : [];
          const at = previous.indexOf(key);
          const successor = at < 0 ? undefined : previous.slice(at + 1).find(id => order.includes(id));
          const predecessor = at < 0 ? undefined : previous.slice(0, at).findLast(id => order.includes(id));
          order.splice(successor ? order.indexOf(successor) : predecessor ? order.indexOf(predecessor) + 1 : order.length, 0, key);
        }
        effects.push(reverseEffect(next, { target: 'order', beforeVersion: next.orderRevision, before: { exists: true, value: order }, after: { exists: true, value: next.order } }, revision, actorId, now));
      }
    }

    const parent = invalidParent(next);
    const dangling = danglingConnection(next);
    if (parent || dangling) {
      const connector = next.connections.find(c => c.id === dangling);
      const objects = new Map(next.objects.map(o => [o.id, o]));
      const chain = new Set<string>();
      for (let key = parent; key && !chain.has(key); key = objects.get(key)?.parent ?? undefined) chain.add(key);
      const cause = applied.findLast(effect => {
        if (effect.connectionId === dangling && dangling && (!effect.field || effect.field === 'ends')) return true;
        const key = effect.objectId;
        if (!key) return false;
        if (connector && !objects.has(key) && [connector.ends.source.objectId, connector.ends.target.objectId].includes(key)) return true;
        return !!parent && (effect.target === 'object' || effect.field === 'parent') &&
          (chain.has(key) || (!objects.has(parent) && objects.get(key)?.parent === parent));
      });
      if (!cause) throw new BoardError('The task cannot be reversed while keeping the board valid.', 409);
      blocked.add(cause);
      continue;
    }
    next.revision = revision; next.updatedAt = now;
    next.history = [...board.history, {
      id: requestId, revision, actorId, timestamp: now, kind: 'change', effects, taskUndo: { taskId, unresolved: [...unresolved.values()] },
    }];
    return parseBoard(serializeBoard(next));
  }
}


export function applyRequest(board: Board, request: ChangeRequest, actorId: string, now = new Date().toISOString(), agentChange?: AgentChange): Board {
  if (!record(request) || !id(request.id) || !Array.isArray(request.commands) || (request.commands.length === 0 && request.revert === undefined && request.undoTask === undefined && request.resolve === undefined && !agentChange?.conflicts?.length) || request.commands.length > 500 || !board.participants[actorId]) throw new BoardError('Invalid board change request.');
  const receipt = board.history.find(e => e.id === request.id);
  if (receipt) {
    if (receipt.actorId !== actorId) throw new BoardError('This save belongs to a different participant.', 409);
    return board;
  }
  if (request.undoTask !== undefined) {
    if (!id(request.undoTask) || request.commands.length || request.revert !== undefined || request.resolve !== undefined ||
        board.participants[actorId].kind !== 'human') throw new BoardError('Invalid agent task undo request.');
    return undoAgentTask(board, request.id, request.undoTask, actorId, now);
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
    if (!original || original.taskUndo || original.actorId !== actorId || original.effects.some(e => !undoableTargets.includes(e.target) && e.target !== 'asset'))
      throw new BoardError('This action cannot be undone.', 409);
    const next = clone(board), revision = board.revision + 1;
    const effects: Effect[] = [];
    for (const effect of [...original.effects].reverse()) {
      if (effect.target !== 'asset') effects.push(reverseEffect(next, effect, revision, actorId, now));
    }
    next.revision = revision; next.updatedAt = now;
    next.history.push({ id: request.id, revision, actorId, timestamp: now, kind: 'change', effects, reverts: original.revision });
    return parseBoard(serializeBoard(next));
  }
  if (request.resolve !== undefined) checkResolution(board, request, actorId);
  const touched = new Set<string>(), creates = new Set<string>();
  const used = (v: string) => board.objects.some(o => o.id === v) || board.connections.some(c => c.id === v) || Object.hasOwn(board.tombstones, v) || creates.has(v) ||
    board.discussions.some(d => d.id === v || d.messages.some(m => m.id === v));
  let current: unknown;
  try {
  for (const command of request.commands) {
    current = command;
    if (!record(command) || !['create', 'set', 'delete', 'order', 'asset', 'connect', 'set-connection', 'disconnect', 'discuss', 'reply', 'rename'].includes(command.type)) throw new BoardError('Unsupported board operation.');
    if (command.type === 'rename') {
      if (command.participantId !== actorId) throw new BoardError('You can only change your own name.', 403);
      const problem = nameProblem(board, actorId, command.name);
      if (problem) throw new BoardError(problem);
      if (touched.has('rename')) throw new BoardError('A change renames you more than once.'); touched.add('rename'); continue;
    }
    if (command.type === 'discuss' || command.type === 'reply') {
      const message: unknown = command.type === 'discuss' ? (record(command.discussion) ? command.discussion.message : undefined) : command.message;
      checkNewMessage(message, board);
      if (command.type === 'discuss' && (!id(command.discussion.id) || used(command.discussion.id) || command.discussion.id === message.id)) throw new BoardError(discussionIdentity);
      if (used(message.id)) throw new BoardError(discussionIdentity);
      if (command.type === 'discuss') creates.add(command.discussion.id);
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
      if (command.field === 'assetId' && (!fieldsOf(object.type).includes('assetId') || typeof command.value !== 'string' || !/^[0-9a-f]{64}$/.test(command.value))) throw new BoardError(documentMessage);
      if (command.field === 'shape' && (object.type !== 'shape' || !(SHAPE_KINDS as readonly unknown[]).includes(command.value))) throw new BoardError('Invalid shape outline.');
      if (command.field === 'images' && (object.type !== 'document' || !record(command.value))) throw new BoardError(documentMessage);
      if (command.field === 'parent' && command.value !== null && !id(command.value)) throw new BoardError(parentMessage);
      if (command.field === 'geometry' && (!record(command.value) || Object.keys(command.value).some(k => !['x', 'y', 'width', 'height', 'rotation'].includes(k)) || !geometry({ ...object.geometry, ...command.value }))) throw new BoardError('Invalid object geometry.');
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
    versions: { ...(record(v.versions) ? clone(v.versions) : {}), ...Object.fromEntries(fields.map(f => [f, revision])) },
    provenance: { ...(record(v.provenance) ? clone(v.provenance) : {}), createdBy: actorId, createdAt: now, updatedBy: actorId, updatedAt: now }
  });
  const stamp = (message: NewMessage): Message => ({ id: message.id, text: message.text, mentions: [...message.mentions], authorId: actorId, createdAt: now });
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
    } else if (command.type === 'discuss') {
      const origin = next.objects.find(o => o.id === command.discussion.objectId);
      if (!origin) throw new BoardError('A discussion must start from an object on this board.');
      const discussion: Discussion = { id: command.discussion.id, origin: { objectId: origin.id, incarnation: origin.incarnation, type: origin.type }, createdBy: actorId, createdAt: now, messages: [stamp(command.discussion.message)] };
      entry.effects.push({ target: 'discussion', discussionId: discussion.id, before: { exists: false }, after: { exists: true, value: clone(discussion) }, beforeVersion: 0 });
      next.discussions.push(discussion);
    } else if (command.type === 'reply') {
      const discussion = next.discussions.find(d => d.id === command.discussionId);
      if (!discussion) throw new BoardError('This discussion is not on this board.');
      const message = stamp(command.message);
      entry.effects.push({ target: 'message', discussionId: discussion.id, messageId: message.id, before: { exists: false }, after: { exists: true, value: clone(message) }, beforeVersion: 0 });
      discussion.messages.push(message);
    } else if (command.type === 'rename') {
      const actor = next.participants[actorId];
      entry.effects.push({ target: 'participant', participantId: actorId, before: { exists: true, value: actor.name }, after: { exists: true, value: command.name }, beforeVersion: 0 });
      next.participants[actorId] = { ...actor, name: command.name };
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
      const index = next.objects.findIndex(o => o.id === command.objectId), object = next.objects[index];
      if (!object) throw new BoardError('An object is edited after removal in the same change.');
      if (command.type === 'delete') {
        entry.effects.push({ target: 'object', objectId: object.id, before: { exists: true, value: clone(object) }, after: { exists: false }, beforeVersion: object.revision, incarnation: object.incarnation });
        next.objects.splice(index, 1); next.tombstones[object.id] = revision; order(next.order.filter(v => v !== object.id));
      } else {
        const updated = setLocal(object, command.field, command.value);
        entry.effects.push({ target: 'field', objectId: object.id, field: command.field, before: { exists: true, value: clone(valueAt(object, command.field)) }, after: { exists: true, value: clone(valueAt(updated, command.field)) }, beforeVersion: versionOf(object, command.field), incarnation: object.incarnation });
        updated.revision = revision; updated.versions = { ...object.versions, [command.field]: revision };
        updated.provenance = { ...object.provenance, updatedBy: actorId, updatedAt: now }; next.objects[index] = updated;
      }
    }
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
export function diff(base: Board, local: Board): Command[] {
  const commands: Command[] = [], ids = new Set(local.objects.map(o => o.id)), links = new Set(local.connections.map(c => c.id));
  for (const actor of Object.values(local.participants)) {
    if (base.participants[actor.id]?.name !== actor.name) commands.push({ type: 'rename', participantId: actor.id, name: actor.name });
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
            value = Object.fromEntries(['x', 'y', 'width', 'height', 'rotation'].map(k => [k, object.geometry[k]]));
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
  // Messages are only ever added, so new ones are all a draft holds. A discussion starts while its object is
  // still on the board: before the object's removal in the same draft, or after the object's creation.
  const draft = (m: Message): NewMessage => ({ id: m.id, text: m.text, mentions: clone(m.mentions) });
  const early: Command[] = [], saved = new Set(base.objects.map(o => o.id));
  for (const discussion of local.discussions) {
    const previous = base.discussions.find(d => d.id === discussion.id), known = new Set(previous?.messages.map(m => m.id));
    const added = discussion.messages.filter(m => !known.has(m.id)), objectId = discussion.origin.objectId;
    // An object made and removed within one draft never reaches the board, so neither can its discussion.
    if (!previous && !saved.has(objectId) && !ids.has(objectId)) continue;
    const target = previous || saved.has(objectId) ? early : commands;
    if (!previous && added.length) target.push({ type: 'discuss', discussion: { id: discussion.id, objectId, message: draft(added.shift()!) } });
    for (const message of added) target.push({ type: 'reply', discussionId: discussion.id, message: draft(message) });
  }
  const firstChange = commands.findIndex(c => c.type !== 'asset');
  commands.splice(firstChange < 0 ? commands.length : firstChange, 0, ...early);
  return commands;
}
/** The author of a message this browser has not saved yet: the host stamps the real one on save. */
export const PENDING_AUTHOR = '';
export const pendingMessage = (message: NewMessage, now = new Date().toISOString()): Message =>
  ({ id: message.id, text: message.text, mentions: clone(message.mentions), authorId: PENDING_AUTHOR, createdAt: now });
export function overlay(board: Board, commands: Command[]): Board {
  const local = clone(board);
  for (const c of commands) {
    if (c.type === 'create') { local.objects.push(clone(c.object) as BoardObject); local.order.push(c.object.id); }
    else if (c.type === 'delete') { local.objects = local.objects.filter(o => o.id !== c.objectId); local.order = local.order.filter(id => id !== c.objectId); }
    else if (c.type === 'order') local.order = clone(c.order);
    else if (c.type === 'asset') local.assets[c.asset.id] ??= { ...clone(c.asset), path: assetPath(c.asset), provenance: { createdBy: board.ownerId, createdAt: board.updatedAt } } as Asset;
    else if (c.type === 'connect') local.connections.push(clone(c.connection) as Connection);
    else if (c.type === 'disconnect') local.connections = local.connections.filter(x => x.id !== c.connectionId);
    else if (c.type === 'set-connection') local.connections = local.connections.map(x => x.id === c.connectionId ? setConnectionLocal(x, c.field, c.value) : x);
    else if (c.type === 'discuss') {
      const origin = local.objects.find(o => o.id === c.discussion.objectId);
      local.discussions.push({ id: c.discussion.id, origin: { objectId: c.discussion.objectId, incarnation: origin?.incarnation ?? 0, type: origin?.type ?? 'object' },
        createdBy: PENDING_AUTHOR, createdAt: new Date().toISOString(), messages: [pendingMessage(c.discussion.message)] });
    } else if (c.type === 'rename') local.participants = withName(local.participants, c.participantId, c.name);
    else if (c.type === 'reply') local.discussions = local.discussions.map(d => d.id === c.discussionId ? { ...d, messages: [...d.messages, pendingMessage(c.message)] } : d);
    else local.objects = local.objects.map(o => o.id === c.objectId ? setLocal(o, c.field, c.value) : o);
  }
  return local;
}
