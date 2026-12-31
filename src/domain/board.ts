// Public board interface. Internal modules import their dependencies directly.
export {
  ASSET_ID_PATTERN, ASSET_TYPES, ASSET_TYPES_MESSAGE, assetPath, BOARD_DISCUSSION_ORIGIN, BoardError, canonicalJson,
  canvasGeometry, clone, COMMAND_TYPES, CONNECTION_FIELDS, CONNECTOR_PAINT_PATTERN, CONTAINER_TYPES,
  containersBehind, DOCUMENT_CONFLICT, EFFECT_TARGETS, FULL_IMAGE, hasReaction, HTML_TYPE, isAssetObjectType,
  isDocumentType, isFillTransparency, isImageType, isStrokePattern, isStrokeWidth, isTextAlignment, isTextOpacity,
  isTextSize, isTextStyle, MARKDOWN_TYPE, matchingAsset, MAX_ASSET_BYTES, MAX_BOARD_TITLE_LENGTH, MAX_COORDINATE,
  MAX_FOLDER_NAME_LENGTH, objectNumbers, objectsById,
  DEFAULT_FOLDER_NAME, MAX_MESSAGE_LENGTH, MAX_STROKE_POINTS, MAX_SUGGESTION_LENGTH, MAX_SUGGESTIONS, SUGGESTIONS_RULE, OBJECT_FIELDS, OBJECT_SIZE_LIMITS, objectName, objectTypeName,
  PAINT_PATTERN, REACTION_EMOJIS, referencedObject, setConnectionLocal, setLocal, SHAPE_KINDS, shapeKind,
  STROKE_PATTERNS, subtree, TEXT_ALIGNMENTS, TEXT_SIZE_LIMITS, TEXT_STYLES, titleVersion, valueAt, versionOf,
  type Actor, type AgentChange, type Area, type AgentConflict, type Asset, type Board, type BoardObject, type ChangeRequest,
  type Command, type CommandType, type Connection, type ConnectionField, type Discussion, type Effect, type Field, type Folder,
  type Geometry, type Handle, type HistoryEntry, type ImageCrop, type Message, type NewAsset, type NewConnection,
  type NewMessage, type NewObject, type ObjectStyle, type ObjectType, type ReactionEmoji, type Resolution,
  type ShapeKind, type StrokePattern, type StrokePoint, type TextStyle,
} from './board-model.ts';
export { isNewConnection, isNewObject, validSuggestions } from './board-validation.ts';
export {
  createBoard, freezeBoard, MAX_DOCUMENT_IMAGES, parseBoard, portableName, serializeBoard, unregisteredFile,
} from './board-file.ts';
export { applyRequest, applyRequestWithResult, type ChangeResult, type CreatedMessage } from './board-changes.ts';
export { diff, DIFF_EMITS, equal, overlay, PENDING_AUTHOR, pendingMessage } from './board-draft.ts';
