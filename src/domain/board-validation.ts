import { isId as id, isRecord } from './validation.ts';
import { isLinkAddress, isLinkPreview } from './link.ts';
import { nameProblem } from './participants.ts';
import { iconProblem, isTaken } from './participant-icons.ts';
import {
  ASSET_ID_PATTERN, ASSET_TYPES, ASSET_TYPES_MESSAGE, assetPath, BOARD_DISCUSSION_ORIGIN, BoardError,
  COMMAND_TYPES, CONNECTION_FIELDS, CONNECTOR_PAINT_PATTERN, DOCUMENT_CONFLICT, fieldsOf, GEOMETRY_KEYS,
  isDocumentType, isFillTransparency, isStrokePattern, isStrokeWidth, isTextAlignment, isTextOpacity, isTextSize,
  isTextStyle, objectTypeName, MAX_AREA_OBJECTS, MAX_AREA_POINTS, MAX_ASSET_BYTES, MAX_BOARD_TITLE_LENGTH, MAX_COORDINATE, MAX_FOLDER_NAME_LENGTH,
  MAX_FOLDERS, MAX_MESSAGE_LENGTH, MAX_STROKE_POINTS, MAX_SUGGESTION_LENGTH, MAX_SUGGESTIONS, SUGGESTIONS_RULE,
  OBJECT_FIELDS, OBJECT_SIZE_LIMITS, OPTIONAL_STYLE_FIELDS, PAINT_FIELDS, PAINT_PATTERN, REACTION_EMOJIS, setConnectionLocal, SHAPE_KINDS,
  titleVersion, versionOf,
  type Area, type Asset, type Board, type BoardObject, type Command, type Connection, type ConnectionEnds, type ConnectionField,
  type ConnectionStyle, type Discussion, type Endpoint, type Field, type Folder, type Geometry, type ImageCrop, type Message,
  type NewAsset, type NewConnection, type NewMessage, type NewObject, type ObjectStyle, type ReactionEmoji,
  type StrokePoint,
} from './board-model.ts';

export function record(v: unknown): v is Record<string, any> { return isRecord(v); }
export function revision(v: unknown): v is number { return Number.isSafeInteger(v) && (v as number) >= 0; }
export function date(v: unknown): v is string { return typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v; }

function isImageCrop(value: unknown): value is ImageCrop | null {
  if (value === null) return true;
  if (!record(value)) return false;
  const { x, y, width, height } = value;
  return [x, y, width, height].every(Number.isFinite) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000000001 && y + height <= 1.000000001;
}

/** Custom names may be cleared to restore the automatic name. */
const validObjectName = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_BOARD_TITLE_LENGTH && value === value.trim() && !/[\p{Cc}]/u.test(value);

const STYLE_FIELDS = [...PAINT_FIELDS, ...OPTIONAL_STYLE_FIELDS] as readonly string[];

const MAX_TEXT_LENGTH = 200_000;
const MAX_LABEL_LENGTH = 1_000;
const textLimitMessage = () => `Text exceeds the limit of ${MAX_TEXT_LENGTH.toLocaleString('en-US')} characters.`;

function geometry(v: unknown): v is Geometry {
  const { width, height } = OBJECT_SIZE_LIMITS;
  return record(v) && GEOMETRY_KEYS.every(k => Number.isFinite(v[k])) &&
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
/** A link card holds its address and saved preview; no other object does. */
function validLinkContent(type: unknown, content: Record<string, unknown>): boolean {
  if (type !== 'link') return typeof type !== 'string' || objectTypeName(type) === 'Object' || (content['url'] === undefined && content['preview'] === undefined);
  return isLinkAddress(content['url']) && isLinkPreview(content['preview']);
}
/** Whether `v` is a valid object to create, as a `create` command carries it. */
export function isNewObject(v: unknown): v is NewObject {
  return record(v) && (v['name'] === undefined || validObjectName(v['name'])) && (v['nameNumber'] === undefined || (revision(v['nameNumber']) && v['nameNumber'] > 0)) && id(v['id']) && typeof v['type'] === 'string' && v['type'].length > 0 && v['type'].length <= 80 &&
    record(v['content']) && typeof v['content']['text'] === 'string' && v['content']['text'].length <= MAX_TEXT_LENGTH &&
    (v['content']['crop'] === undefined || (v['type'] === 'image' && isImageCrop(v['content']['crop']))) && (v['type'] !== 'stroke' || strokePoints(v['content']['points'])) && validLinkContent(v['type'], v['content']) && geometry(v['geometry']) && style(v['style']) &&
    (v['parent'] === undefined || v['parent'] === null || id(v['parent']));
}

const handles = ['top', 'right', 'bottom', 'left'];
function endpoint(v: unknown): v is Endpoint { return record(v) && id(v['objectId']) && handles.includes(v['handle']); }
function ends(v: unknown): v is ConnectionEnds { return record(v) && endpoint(v['source']) && endpoint(v['target']) && v['source'].objectId !== v['target'].objectId; }
function connectionStyle(v: unknown): v is ConnectionStyle { return record(v) && typeof v['stroke'] === 'string' && CONNECTOR_PAINT_PATTERN.test(v['stroke']) && ['none', 'end', 'both'].includes(v['arrow']); }
function label(v: unknown): v is string { return typeof v === 'string' && v.length <= MAX_LABEL_LENGTH; }
/** Whether `v` is a valid connector to create, as a `connect` command carries it. */
export function isNewConnection(v: unknown): v is NewConnection { return record(v) && id(v['id']) && ends(v['ends']) && label(v['label']) && connectionStyle(v['style']); }

function validConnectionField(connection: Connection, field: ConnectionField, value: unknown): boolean {
  if (field === 'label') return label(value);
  if (!record(value)) return false;
  const allowed = field === 'ends' ? ['source', 'target'] : ['stroke', 'arrow'];
  if (Object.keys(value).some(k => !allowed.includes(k))) return false;
  const merged = setConnectionLocal(connection, field, value)[field];
  return field === 'ends' ? ends(merged) : connectionStyle(merged);
}

function newAsset(v: unknown): v is NewAsset {
  return record(v) && typeof v['id'] === 'string' && ASSET_ID_PATTERN.test(v['id']) && Object.hasOwn(ASSET_TYPES, v['mediaType']) &&
    Number.isSafeInteger(v['size']) && v['size'] >= (isDocumentType(v['mediaType']) ? 0 : 1) && v['size'] <= MAX_ASSET_BYTES && typeof v['name'] === 'string' && v['name'].length <= 255 &&
    (v['path'] === undefined || v['path'] === assetPath(v as NewAsset));
}
export function fullAsset(key: string, v: unknown, b: Board): v is Asset {
  return record(v) && newAsset(v) && v.id === key && v.path === assetPath(v) && !/[\\/]/.test(v.name) && record(v.provenance) && id(v.provenance['createdBy']) && Object.hasOwn(b.participants, v.provenance['createdBy']) && date(v.provenance['createdAt']);
}

const MAX_MESSAGE_SELECTION = 100;
const discussionIdentity = 'Invalid or reused discussion identity.';
function messageText(v: unknown): v is string { return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_MESSAGE_LENGTH; }
function mentions(v: unknown, b: Board): v is string[] {
  return Array.isArray(v) && v.length <= 100 && new Set(v).size === v.length && v.every(m => typeof m === 'string' && Object.hasOwn(b.participants, m));
}
// Board object IDs only, so a message can never point an agent at a host file.
function selection(v: unknown): v is string[] | undefined {
  return v === undefined || (Array.isArray(v) && v.length <= MAX_MESSAGE_SELECTION && new Set(v).size === v.length && v.every(id));
}
const areaRule = `A circled area is 3 to ${MAX_AREA_POINTS} points on the board with up to ${MAX_AREA_OBJECTS} object IDs.`;
/** The loop and the objects of a circled area. Like a selection, it names board objects only, which may since have been removed. */
function area(v: unknown): v is Area | undefined {
  if (v === undefined) return true;
  if (!record(v)) return false;
  const points = v['points'], objectIds = v['objectIds'];
  return Array.isArray(points) && points.length >= 3 && points.length <= MAX_AREA_POINTS && points.every(point =>
    Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value) && Math.abs(value as number) <= MAX_COORDINATE)) &&
    Array.isArray(objectIds) && objectIds.length >= 1 && objectIds.length <= MAX_AREA_OBJECTS && new Set(objectIds).size === objectIds.length && objectIds.every(id);
}
/** One to three distinct short options an agent offers as replies: trimmed, on one line, with no `@` that could mention someone. */
export function validSuggestions(v: unknown): v is string[] {
  return Array.isArray(v) && v.length >= 1 && v.length <= MAX_SUGGESTIONS &&
    v.every(item => typeof item === 'string' && item.length > 0 && item === item.trim() && [...item].length <= MAX_SUGGESTION_LENGTH && !/[\p{Cc}\p{Zl}\p{Zp}@]/u.test(item)) &&
    new Set(v.map(item => item.normalize('NFC').toLowerCase())).size === v.length;
}
function checkNewMessage(v: unknown, b: Board, actorId?: string): asserts v is NewMessage {
  if (!record(v) || !id(v['id'])) throw new BoardError(discussionIdentity);
  if (!messageText(v['text'])) throw new BoardError(`Write a message of up to ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`);
  if (v['mentions'] !== undefined && !mentions(v['mentions'], b)) throw new BoardError('Mentions must name a participant on this board.');
  if (v['replyTo'] !== undefined && !id(v['replyTo'])) throw new BoardError('Invalid reply message ID.');
  if (!selection(v['selection'])) throw new BoardError(`A message selection must list up to ${MAX_MESSAGE_SELECTION} board object IDs.`);
  if (!area(v['area'])) throw new BoardError(areaRule);
  if (v['suggestions'] !== undefined) {
    if (actorId === undefined || b.participants[actorId]?.kind !== 'agent') throw new BoardError('Only an agent can offer quick replies.', 403);
    if (!validSuggestions(v['suggestions'])) throw new BoardError(SUGGESTIONS_RULE);
  }
}
export function reactionEmoji(value: unknown): value is ReactionEmoji {
  return REACTION_EMOJIS.some(emoji => emoji === value);
}

function validReactions(value: unknown, board: Board): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  // Each allowed emoji can occur only once, which also bounds the list.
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
  return record(v) && id(v['id']) && messageText(v['text']) && mentions(v['mentions'], b) && selection(v['selection']) && area(v['area']) && (v['suggestions'] === undefined || (validSuggestions(v['suggestions']) && b.participants[v['authorId'] as string]?.kind === 'agent')) && validReactions(v['reactions'], b) && id(v['authorId']) && Object.hasOwn(b.participants, v['authorId']) && date(v['createdAt']);
}
export function fullDiscussion(v: unknown, b: Board): v is Discussion {
  const earlier = new Set<string>();
  return record(v) && id(v['id']) && record(v['origin']) &&
    (v['origin']['objectId'] === null ? v['origin']['incarnation'] === BOARD_DISCUSSION_ORIGIN.incarnation && v['origin']['type'] === BOARD_DISCUSSION_ORIGIN.type
      : id(v['origin']['objectId']) && revision(v['origin']['incarnation']) && typeof v['origin']['type'] === 'string') &&
    id(v['createdBy']) && Object.hasOwn(b.participants, v['createdBy']) && date(v['createdAt']) &&
    (v['folderId'] === undefined || (v['origin']['objectId'] !== null && id(v['folderId']))) &&
    (v['archived'] === undefined || (v['origin']['objectId'] !== null && record(v['archived']) && id(v['archived']['by']) && Object.hasOwn(b.participants, v['archived']['by']) && date(v['archived']['at']))) &&
    Array.isArray(v['messages']) && v['messages'].length > 0 && v['messages'].every(m => {
      if (!fullMessage(m, b) || (m.replyTo !== undefined && !earlier.has(m.replyTo))) return false;
      earlier.add(m.id);
      return true;
    });
}

/** A folder name is one trimmed line of up to `MAX_FOLDER_NAME_LENGTH` characters. */
const folderNameMessage = `Name the folder in up to ${MAX_FOLDER_NAME_LENGTH} characters on one line.`;
const validFolderName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_FOLDER_NAME_LENGTH && v === v.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(v);
const folderMissing = 'This folder is not on this board.';
export function fullFolder(v: unknown, b: Board): v is Folder {
  return record(v) && id(v['id']) && validFolderName(v['name']) && id(v['createdBy']) && Object.hasOwn(b.participants, v['createdBy']) && date(v['createdAt']);
}

function provenance(v: unknown, b: Board): boolean {
  return record(v) && id(v['createdBy']) && Object.hasOwn(b.participants, v['createdBy']) && id(v['updatedBy']) && Object.hasOwn(b.participants, v['updatedBy']) && date(v['createdAt']) && date(v['updatedAt']);
}
function clocks(v: Record<string, any>, b: Board, fields: readonly string[]): boolean {
  if (!revision(v['revision']) || !record(v['versions'])) return false;
  const last = v['revision'], versions = v['versions'];
  return last <= b.revision && revision(v['incarnation']) && v['incarnation'] <= last && fields.every(k => revision(versions[k]) && versions[k] <= last) && provenance(v['provenance'], b);
}
export function fullConnection(v: unknown, b: Board): v is Connection { return isNewConnection(v) && clocks(v, b, CONNECTION_FIELDS); }
function optionalClock(v: BoardObject, field: Field): boolean { return v.versions[field] === undefined || (revision(v.versions[field]) && v.versions[field] <= v.revision); }
export function fullObject(v: unknown, b: Board): v is BoardObject {
  return isNewObject(v) && clocks(v, b, ['text', 'geometry', 'style']) && optionalClock(v as BoardObject, 'parent') && optionalClock(v as BoardObject, 'name');
}

export const documentMessage = 'A document must use a Markdown or HTML file registered on this board. Markdown images must also be registered.';

export const parentMessage = 'Objects can only be placed in an existing group or section.';

/** The board item a command changes or creates. */
function commandTarget(command: unknown): string | undefined {
  if (!record(command)) return;
  for (const key of ['objectId', 'connectionId', 'discussionId', 'folderId']) if (typeof command[key] === 'string') return command[key];
  for (const key of ['object', 'connection', 'discussion', 'asset', 'folder']) {
    const item = command[key];
    if (record(item) && typeof item['id'] === 'string') return item['id'];
  }
}
export function aboutCommand(error: unknown, command: unknown) {
  if (error instanceof BoardError) error.id ??= commandTarget(command);
  return error;
}

export function checkCommands(board: Board, commands: Command[], actorId: string): void {
  const touched = new Set<string>(), creates = new Set<string>();
  // IDs can themselves be "title" or "item:field". Keep them separate from field keys.
  const removals = new Set<string>(), discussionChanges = new Set<string>();
  function once(keys: Set<string>, key: string, message: string) {
    if (keys.has(key)) throw new BoardError(message);
    keys.add(key);
  }
  const used = (v: string) => board.objects.some(o => o.id === v) || board.connections.some(c => c.id === v) || Object.hasOwn(board.tombstones, v) || creates.has(v) ||
    board.discussions.some(d => d.id === v || d.messages.some(m => m.id === v)) || board.folders.some(f => f.id === v);
  let hasBoardDiscussion = board.discussions.some(d => d.origin.objectId === null);
  // Folders and conversations as this change leaves them so far, so its commands read in order.
  const folders = new Set(board.folders.map(f => f.id)), conversations = new Set(board.discussions.map(d => d.id)), moved = new Set<string>();
  const boardDiscussions = new Set(board.discussions.filter(d => d.origin.objectId === null).map(d => d.id));
  let current: unknown;
  try {
    for (const command of commands) {
      current = command;
      if (!record(command) || !(COMMAND_TYPES as readonly unknown[]).includes(command.type)) throw new BoardError('Unsupported board operation.');
      if (command.type === 'set-title') {
        if (!command.title || !validObjectName(command.title)) throw new BoardError('Enter a board name of up to 120 characters without line breaks.');
        if (command.expected !== titleVersion(board)) throw new BoardError('The board name changed. Reload before renaming it.', 409);
        once(touched, command.type, 'A change names the board more than once.'); continue;
      }
      if (command.type === 'rename') {
        if (command.participantId !== actorId) throw new BoardError('You can only change your own name.', 403);
        const problem = nameProblem(board, actorId, command.name);
        if (problem) throw new BoardError(problem);
        once(touched, command.type, 'A change renames you more than once.'); continue;
      }
      if (command.type === 'icon') {
        if (command.participantId !== actorId) throw new BoardError('You can only change your own icon.', 403);
        const problem = iconProblem(board.participants, actorId, command.icon);
        if (problem && !(command.ifFree === true && isTaken(board.participants, command.icon, actorId))) throw new BoardError(problem);
        once(touched, command.type, 'A change sets your icon more than once.'); continue;
      }
      if (command.type === 'discuss' || command.type === 'reply') {
        const message: unknown = command.type === 'discuss' ? (record(command.discussion) ? command.discussion.message : undefined) : command.message;
        checkNewMessage(message, board, actorId);
        if (used(message.id)) throw new BoardError(discussionIdentity);
        if (command.type === 'discuss') {
          const global = command.discussion.objectId === null;
          const createsDiscussion = !global || !hasBoardDiscussion;
          if (!id(command.discussion.id) || (createsDiscussion && (used(command.discussion.id) || command.discussion.id === message.id))) {
            throw new BoardError(discussionIdentity);
          }
          if (createsDiscussion) { creates.add(command.discussion.id); conversations.add(command.discussion.id); if (global) boardDiscussions.add(command.discussion.id); }
          if (global) hasBoardDiscussion = true;
        }
        creates.add(message.id); continue;
      }
      if (command.type === 'create') {
        if (record(command.object) && record(command.object.content) && typeof command.object.content.text === 'string' && command.object.content.text.length > MAX_TEXT_LENGTH) throw new BoardError(textLimitMessage());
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
        if (new Set(command.order).size !== command.order.length) throw new BoardError('Object stacking order does not match the board.');
        once(touched, command.type, 'A change contains duplicate layer operations.'); continue;
      }
      if (command.type === 'set-connection' || command.type === 'disconnect') {
        const duplicate = 'A change contains duplicate connector fields.';
        const connection = board.connections.find(c => c.id === command.connectionId);
        if (!connection || command.incarnation !== connection.incarnation) throw new BoardError('This connector changed or was removed. Reload to get the current board.', 409);
        if (command.type === 'disconnect') {
          if (command.expected !== connection.revision) throw new BoardError('This connector has newer changes. Reload before removing it.', 409);
          once(removals, connection.id, duplicate);
        } else {
          if (!(CONNECTION_FIELDS as readonly string[]).includes(command.field) || command.expected !== connection.versions[command.field]) throw new BoardError('This field has newer changes. Reload to keep them.', 409);
          if (!validConnectionField(connection, command.field, command.value)) throw new BoardError('Invalid connector change.');
          once(touched, `${connection.id}:${command.field}`, duplicate);
        }
        continue;
      }
      if (command.type === 'archive' || command.type === 'delete-discussion') {
        const discussion = board.discussions.find(d => d.id === command.discussionId);
        if (!discussion) throw new BoardError('This discussion is not on this board.', 409);
        if (discussion.origin.objectId === null) throw new BoardError('The board discussion stays open.');
        if (command.type === 'archive' && typeof command.archived !== 'boolean') throw new BoardError('Invalid discussion archive.');
        once(discussionChanges, discussion.id, 'A change contains duplicate discussion operations.');
        if (command.type === 'delete-discussion') conversations.delete(discussion.id);
        continue;
      }
      if (command.type === 'create-folder') {
        if (!record(command.folder) || !id(command.folder.id) || used(command.folder.id) || folders.has(command.folder.id)) throw new BoardError('Invalid or reused folder identity.');
        if (!validFolderName(command.folder.name)) throw new BoardError(folderNameMessage);
        if (folders.size >= MAX_FOLDERS) throw new BoardError(`A board holds up to ${MAX_FOLDERS} folders.`);
        creates.add(command.folder.id); folders.add(command.folder.id); continue;
      }
      if (command.type === 'rename-folder' || command.type === 'delete-folder') {
        if (!folders.has(command.folderId)) throw new BoardError(folderMissing, 409);
        if (command.type === 'rename-folder') { if (!validFolderName(command.name)) throw new BoardError(folderNameMessage); } else folders.delete(command.folderId);
        continue;
      }
      if (command.type === 'move-discussion') {
        if (!conversations.has(command.discussionId)) throw new BoardError('This discussion is not on this board.', 409);
        if (boardDiscussions.has(command.discussionId)) throw new BoardError('The board discussion stays at the top.');
        if (command.folderId !== null && (typeof command.folderId !== 'string' || !folders.has(command.folderId))) throw new BoardError(folderMissing, 409);
        once(moved, command.discussionId, 'A change contains duplicate discussion operations.');
        continue;
      }
      if (command.type === 'react') {
        if (!id(command.messageId) || command.participantId !== actorId || !reactionEmoji(command.emoji) || typeof command.active !== 'boolean') {
          throw new BoardError('Invalid message reaction.');
        }
        continue;
      }
      command satisfies Extract<Command, { type: 'set' | 'delete' }>;
      const duplicate = 'A change contains duplicate object fields.';
      const object = board.objects.find(o => o.id === command.objectId);
      if (!object || command.incarnation !== object.incarnation) throw new BoardError('This object changed or was removed. Reload to get the current board.', 409);
      if (command.type === 'delete') {
        if (command.expected !== object.revision) throw new BoardError('This object has newer changes. Reload before deleting it.', 409);
        once(removals, object.id, duplicate);
      } else {
        if (!(OBJECT_FIELDS as readonly string[]).includes(command.field) || command.expected !== versionOf(object, command.field)) {
          throw new BoardError(command.field === 'assetId' ? `${DOCUMENT_CONFLICT} Copy your draft before reloading.` : 'This field has newer changes. Reload to keep them.', 409);
        }
        if (command.field === 'name' && !validObjectName(command.value)) throw new BoardError('Names have up to 120 characters and no line breaks.');
        if (command.field === 'text') {
          if (typeof command.value !== 'string') throw new BoardError('Invalid object text.');
          if (command.value.length > MAX_TEXT_LENGTH) throw new BoardError(textLimitMessage());
        }
        if (command.field === 'assetId' && (!fieldsOf(object.type).includes('assetId') || typeof command.value !== 'string' || !ASSET_ID_PATTERN.test(command.value))) throw new BoardError(documentMessage);
        if (command.field === 'crop' && (object.type !== 'image' || !isImageCrop(command.value))) throw new BoardError('Invalid image crop.');
        if (command.field === 'shape' && (object.type !== 'shape' || !(SHAPE_KINDS as readonly unknown[]).includes(command.value))) throw new BoardError('Invalid shape outline.');
        if (command.field === 'images' && (object.type !== 'document' || !record(command.value))) throw new BoardError(documentMessage);
        if (command.field === 'url' && (object.type !== 'link' || !isLinkAddress(command.value))) throw new BoardError('A link needs a web address that starts with http:// or https://.');
        if (command.field === 'preview' && (object.type !== 'link' || !isLinkPreview(command.value))) throw new BoardError('Invalid link preview.');
        if (command.field === 'parent' && command.value !== null && !id(command.value)) throw new BoardError(parentMessage);
        if (command.field === 'geometry' && (!record(command.value) || Object.keys(command.value).some(k => !(GEOMETRY_KEYS as readonly string[]).includes(k)) || !geometry({ ...object.geometry, ...command.value }))) throw new BoardError('Invalid object geometry.');
        if (command.field === 'style' && !stylePatch(command.value, object.style)) throw new BoardError('Invalid object style.');
        once(touched, `${object.id}:${command.field}`, duplicate);
      }
    }
  } catch (error) { throw aboutCommand(error, current); }
}
