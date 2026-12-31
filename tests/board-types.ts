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

function historyChangesAreTagged(effect: Effect, cell: Effect['before']) {
  const common = { before: cell, after: cell, beforeVersion: 0 };
  const accept = (change: Effect) => change;
  // @ts-expect-error an object effect needs its object identity
  accept({ ...common, target: 'object' });
  // @ts-expect-error a field effect needs its field
  accept({ ...common, target: 'field', objectId: 'note', incarnation: 1 });
  // @ts-expect-error a connector effect needs its connector identity
  accept({ ...common, target: 'connection' });
  // @ts-expect-error connector fields cannot name object fields
  accept({ ...common, target: 'connection-field', connectionId: 'link', field: 'text', incarnation: 1 });
  // @ts-expect-error an asset effect needs its asset identity
  accept({ ...common, target: 'asset' });
  // @ts-expect-error a discussion effect needs its discussion identity
  accept({ ...common, target: 'discussion' });
  // @ts-expect-error a message effect needs its discussion identity
  accept({ ...common, target: 'message', messageId: 'message' });
  // @ts-expect-error a reaction effect needs its participant identity
  accept({ ...common, target: 'reaction', discussionId: 'discussion', messageId: 'message', emoji: '👍' });
  // @ts-expect-error a participant effect needs its participant identity
  accept({ ...common, target: 'participant' });
  // @ts-expect-error a title effect has no object identity
  accept({ ...common, target: 'title', objectId: 'note' });
  // @ts-expect-error an order effect has no connector field
  accept({ ...common, target: 'order-change', field: 'ends' });
  // @ts-expect-error only object text fields can carry a text review
  accept({ ...common, target: 'connection-field', connectionId: 'link', field: 'label', incarnation: 1, reviewText: true });
  if (effect.target === 'field') {
    const objectId: string = effect.objectId;
    const field: import('../src/domain/board').Field = effect.field;
    void [objectId, field];
    // @ts-expect-error an object field effect has no connector identity
    effect.connectionId;
  }
}
void historyChangesAreTagged;

function objectTypesRejectTypos(object: BoardObject, newObject: NewObject, record: Record<string, unknown>) {
  // @ts-expect-error object type names are closed to misspellings
  object.type = 'noet';
  // @ts-expect-error creation type names are closed to misspellings
  newObject.type = 'documnet';
  // @ts-expect-error dynamic fields require bracket access
  record.future;
  record['future'];
  object.type = 'note';
  newObject.type = 'document';
}
void objectTypesRejectTypos;
