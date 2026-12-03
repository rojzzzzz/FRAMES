import type { Board, BoardObject } from '../domain/board.ts';
import { boardHint, capText, objectEntry, readObject } from './agent.ts';
import type { ProjectStore } from './store.ts';

type Entry = ReturnType<typeof objectEntry>;
type Part = { items: unknown[]; omitted: Entry[]; truncated: boolean };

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
  /** A whole payload: request, origin, selection, attachments and hint, before the agent asks for more. */
  payloadChars: 120_000,
};

/** What FRAMES sends an agent with a mention (ADR 0003): the request, its origin, the selection, attachments and a one-line hint. */
export type MentionPayload = {
  request: { id: string; taskId: string; discussionId: string; text: string; from: string; agent: string };
  origin: unknown;
  selection: Part;
  attachments: Part;
  board: { title: string; revision: number; hint: string };
};

export async function mentionPayload(store: ProjectStore, input: { discussionId: string; messageId: string; agentName: string }): Promise<MentionPayload> {
  const board = store.read();
  const discussion = board.discussions.find(item => item.id === input.discussionId);
  const message = discussion?.messages.find(item => item.id === input.messageId);
  if (!discussion || !message) throw new Error('The request is not on this board.');
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const origin = objects.get(discussion.origin.objectId);
  const selected = (message.selection ?? []).filter(id => id !== origin?.id).flatMap(id => objects.get(id) ?? []);
  // Selected artifacts are the explicit attachments: board files only, never a host path.
  const artifacts = selected.filter(item => item.type === 'document' || item.type === 'image');
  return {
    request: {
      id: message.id, taskId: message.id, discussionId: discussion.id, text: message.text,
      from: board.participants[message.authorId]?.name ?? 'Someone', agent: input.agentName,
    },
    origin: origin ? await artifact(store, board, origin) : { id: discussion.origin.objectId, type: discussion.origin.type, removed: true },
    selection: await within(store, board, selected.filter(item => !artifacts.includes(item)), MENTION_LIMITS.selectionChars),
    attachments: await attached(store, board, artifacts),
    board: { title: board.title, revision: board.revision, hint: boardHint(board) },
  };
}

/** Bodies in order while their JSON fits `budget`; everything after the first that does not fit becomes an outline entry. */
async function within(store: ProjectStore, board: Board, objects: BoardObject[], budget: number): Promise<Part> {
  const part: Part = { items: [], omitted: [], truncated: false };
  let used = 2;
  for (const object of objects) {
    if (!part.truncated) {
      const item = await body(store, board, object);
      const size = JSON.stringify(item).length + (part.items.length ? 1 : 0);
      if (used + size <= budget) { part.items.push(item); used += size; continue; }
      part.truncated = true;
    }
    part.omitted.push(objectEntry(board, object));
  }
  return part;
}

async function attached(store: ProjectStore, board: Board, objects: BoardObject[]): Promise<Part> {
  const items = await Promise.all(objects.slice(0, MENTION_LIMITS.attachments).map(object => artifact(store, board, object)));
  const omitted = objects.slice(MENTION_LIMITS.attachments).map(object => objectEntry(board, object));
  return { items, omitted, truncated: omitted.length > 0 };
}

/** An object's body with any document source capped at the attachment limit. */
async function artifact(store: ProjectStore, board: Board, object: BoardObject) {
  const item = await body(store, board, object) as Record<string, unknown>;
  if (typeof item.source !== 'string' || item.source.length <= MENTION_LIMITS.attachmentChars) return item;
  return { ...item, source: capText(item.source, MENTION_LIMITS.attachmentChars), truncated: true };
}

async function body(store: ProjectStore, board: Board, object: BoardObject) {
  const result = await readObject(store, board, object);
  return 'item' in result ? result.item : { ...object, missingSource: true };
}
