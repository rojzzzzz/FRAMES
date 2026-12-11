import type {
  Actor, Asset, Board, BoardObject, Connection, Discussion, Effect, Geometry, HistoryEntry, Message, NewAsset, NewConnection, NewMessage, NewObject, ObjectStyle,
} from '../src/domain/board';

// Compiled by npm test. A misspelled field must never be treated as extension data.
function boardTypesRejectTypos(
  board: Board, object: BoardObject, connection: Connection,
  effect: Effect, message: Message, actor: Actor, asset: Asset, discussion: Discussion,
  history: HistoryEntry, geometry: Geometry, style: ObjectStyle, newObject: NewObject, newConnection: NewConnection,
  newAsset: NewAsset, newMessage: NewMessage,
) {
  // @ts-expect-error misspelled board field
  board.titel;
  // @ts-expect-error misspelled object field
  object.nmae;
  // @ts-expect-error misspelled content field
  object.content.txet;
  // @ts-expect-error misspelled provenance field
  object.provenance.createdBt;
  // @ts-expect-error misspelled revision field
  object.versions.txet;
  // @ts-expect-error misspelled connection field
  connection.lable;
  // @ts-expect-error misspelled endpoint field
  connection.ends.source.handel;
  // @ts-expect-error misspelled connection style field
  connection.style.storke;
  // @ts-expect-error misspelled connection revision field
  connection.versions.lable;
  // @ts-expect-error misspelled effect field
  effect.taregt;
  // @ts-expect-error misspelled message field
  message.txet;
  // @ts-expect-error misspelled actor field
  actor.nmae;
  // @ts-expect-error misspelled asset field
  asset.mediaTpye;
  // @ts-expect-error misspelled asset provenance field
  asset.provenance.createdBt;
  // @ts-expect-error misspelled discussion field
  discussion.messgaes;
  // @ts-expect-error misspelled history field
  history.effetcs;
  // @ts-expect-error misspelled geometry field
  geometry.wdith;
  // @ts-expect-error misspelled style field
  style.storke;
  // @ts-expect-error misspelled creation field
  newObject.nmae;
  // @ts-expect-error misspelled creation field
  newConnection.lable;
  // @ts-expect-error misspelled creation field
  newAsset.mediaTpye;
  // @ts-expect-error misspelled creation field
  newMessage.txet;
}

void boardTypesRejectTypos;
