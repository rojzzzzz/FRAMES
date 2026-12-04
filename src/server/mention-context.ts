import type { Board, BoardObject } from '../domain/board.ts';
import { boardHint, capText, objectEntry, readObject } from './agent.ts';
import type { ProjectStore } from './store.ts';

type Entry = ReturnType<typeof objectEntry>;
type ContextPart = { items: unknown[]; omitted: Entry[]; truncated: boolean };

/** Payload limits for a mention, measured in tests/mentions.test.ts against a large board. */
export const MENTION_LIMITS = {
  /** Serialized JSON of the selected objects' bodies. */
  selectionChars: 16_000,
  /** Board artifacts (documents and images) sent in full with one mention. */
  attachments: 4,
  /** Source characters per attached document. */
  attachmentChars: 20_000,
  /** The one-line board hint: four section names of up to 32 characters plus counts. */
  hintChars: 240,
  /** A whole payload as the prompt carries it (`contextJson`): request, origin, selection, attachments and hint. */
  payloadChars: 120_000,
};

/** What FRAMES sends an agent with a mention (ADR 0003): the request, its origin, the selection, attachments and a one-line hint. */
export type MentionPayload = {
  request: { id: string; taskId: string; discussionId: string; text: string; from: string; agent: string; replyTo?: { id: string; text: string; from: string } };
  origin: unknown;
  selection: ContextPart;
  attachments: ContextPart;
  board: { title: string; revision: number; hint: string };
};

export async function mentionPayload(store: ProjectStore, input: { discussionId: string; messageId: string; agentName: string }): Promise<MentionPayload> {
  const board = store.read();
  const discussion = board.discussions.find(item => item.id === input.discussionId);
  const message = discussion?.messages.find(item => item.id === input.messageId);
  if (!discussion || !message) throw new Error('The request is not on this board.');
  const repliedTo = discussion.messages.find(item => item.id === message.replyTo);
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const originId = discussion.origin.objectId;
  const origin = originId === null ? undefined : objects.get(originId);
  const selected = (message.selection ?? []).filter(id => id !== origin?.id).flatMap(id => objects.get(id) ?? []);
  // Selected artifacts are the explicit attachments: board files only, never a host path.
  const artifacts = selected.filter(item => item.type === 'document' || item.type === 'image');
  return fitPayload(board, {
    request: {
      id: message.id, taskId: message.id, discussionId: discussion.id, text: message.text,
      from: board.participants[message.authorId]?.name ?? 'Someone', agent: input.agentName,
      ...(repliedTo && { replyTo: { id: repliedTo.id, text: repliedTo.text, from: board.participants[repliedTo.authorId]?.name ?? 'Someone' } }),
    },
    origin: origin ? await withCappedSource(store, board, origin) : originId === null ? null
      : { id: originId, type: discussion.origin.type, removed: true },
    selection: await fitBudget(store, board, selected.filter(item => !artifacts.includes(item)), MENTION_LIMITS.selectionChars),
    attachments: await attachmentsOf(store, board, artifacts),
    board: { title: board.title, revision: board.revision, hint: boardHint(board) },
  });
}

/** The payload as the prompt carries it. Escaped so text on the board can never close the context block and pose as instructions. */
export const contextJson = (payload: MentionPayload) => JSON.stringify(payload).replace(/</g, '\\u003c');

/** Keeps the payload within `payloadChars`: attachments go first, then selected bodies, then the origin's source is cut. */
function fitPayload(board: Board, payload: MentionPayload): MentionPayload {
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const shed = (part: ContextPart) => {
    const { id } = part.items.pop() as { id: string };
    const object = objects.get(id);
    if (object) part.omitted.unshift(objectEntry(board, object));
    part.truncated = true;
  };
  for (let over = contextJson(payload).length - MENTION_LIMITS.payloadChars; over > 0; over = contextJson(payload).length - MENTION_LIMITS.payloadChars) {
    const origin = payload.origin as Record<string, unknown> | null;
    if (payload.attachments.items.length) shed(payload.attachments);
    else if (payload.selection.items.length) shed(payload.selection);
    else if (typeof origin?.source === 'string' && origin.source) {
      // Each source character is at least one character of JSON, so this always makes progress.
      payload.origin = { ...origin, source: capText(origin.source, Math.max(0, origin.source.length - over)), truncated: true };
    } else break;
  }
  return payload;
}

/** Bodies in order while their JSON fits `budget`; everything after the first that does not fit becomes an outline entry. */
async function fitBudget(store: ProjectStore, board: Board, objects: BoardObject[], budget: number): Promise<ContextPart> {
  const part: ContextPart = { items: [], omitted: [], truncated: false };
  let used = 2;
  for (const object of objects) {
    if (!part.truncated) {
      const item = await readBody(store, board, object);
      const size = JSON.stringify(item).length + (part.items.length ? 1 : 0);
      if (used + size <= budget) { part.items.push(item); used += size; continue; }
      part.truncated = true;
    }
    part.omitted.push(objectEntry(board, object));
  }
  return part;
}

async function attachmentsOf(store: ProjectStore, board: Board, objects: BoardObject[]): Promise<ContextPart> {
  const items = await Promise.all(objects.slice(0, MENTION_LIMITS.attachments).map(object => withCappedSource(store, board, object)));
  const omitted = objects.slice(MENTION_LIMITS.attachments).map(object => objectEntry(board, object));
  return { items, omitted, truncated: omitted.length > 0 };
}

/** An object's body with any document source capped at the attachment limit. */
async function withCappedSource(store: ProjectStore, board: Board, object: BoardObject) {
  const item = await readBody(store, board, object) as Record<string, unknown>;
  if (typeof item.source !== 'string' || item.source.length <= MENTION_LIMITS.attachmentChars) return item;
  return { ...item, source: capText(item.source, MENTION_LIMITS.attachmentChars), truncated: true };
}

async function readBody(store: ProjectStore, board: Board, object: BoardObject) {
  const result = await readObject(store, board, object);
  return 'item' in result ? result.item : { ...object, missingSource: true };
}
