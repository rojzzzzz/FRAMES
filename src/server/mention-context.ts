import { isAssetObjectType, type BoardObject, type Message } from '../domain/board.ts';
import { agentTasks } from '../domain/agent-task.ts';
import { agentChain } from '../domain/agent-mentions.ts';
import { agentBoardView, capText, storeSources, type AgentBoardView, type ContextPart, type OutlineEntry } from './agent-board-view.ts';
import type { ProjectStore } from './store.ts';

/** Payload limits for a mention, measured in tests/mentions.test.ts against a large board. */
export const MENTION_LIMITS = {
  /** Serialized JSON of the selected objects' bodies. */
  selectionChars: 16_000,
  /** A card's shared values in a mention; `read_objects` returns them up to its own limit. */
  sharedChars: 2_000,
  /** Board artifacts (documents and images) sent in full with one mention. */
  attachments: 4,
  /** Source characters per attached document. */
  attachmentChars: 20_000,
  /** Objects of a circled area listed by name; the picture shows them all. */
  areaObjects: 100,
  /** A whole payload as the prompt carries it (`contextJson`): request, origin, selection, attachments and hint. */
  payloadChars: 120_000,
};

/** What FRAMES sends an agent with a mention (ADR 0003): the request, its origin, the selection, attachments and a one-line hint. */
export type MentionPayload = {
  request: { id: string; taskId: string; discussionId: string; text: string; from: string; agent: string;
    /** How many agents handed the request on, when another agent made it. At 2 the answer cannot hand it to another agent. */
    handoffs?: number; replyTo?: { id: string; text: string; from: string } };
  origin: unknown;
  selection: ContextPart;
  /**
   * What the person circled, as names only: the agent sees the picture and reads the objects when it needs them.
   * `message` is set when the area came with an earlier message of the reply chain rather than with this request.
   */
  area?: { message?: string; objects: OutlineEntry[]; more?: number };
  priorObjects: ContextPart;
  attachments: ContextPart;
  board: { title: string; revision: number; hint: string };
};

export async function mentionPayload(store: ProjectStore, input: { discussionId: string; messageId: string; agentName: string }): Promise<MentionPayload> {
  const board = store.read();
  const discussion = board.discussions.find(item => item.id === input.discussionId);
  const message = discussion?.messages.find(item => item.id === input.messageId);
  if (!discussion || !message) throw new Error('The request is not on this board.');
  const repliedTo = discussion.messages.find(item => item.id === message.replyTo);
  const handoffs = agentChain(board).hops(message);
  const view = agentBoardView(board, storeSources(store), card => store.shared.read(card));
  const originId = discussion.origin.objectId;
  const origin = originId === null ? undefined : view.object(originId);
  const selected = (message.selection ?? []).filter(id => id !== origin?.id).flatMap(id => view.object(id) ?? []);
  // Selected artifacts are the explicit attachments: board files only, never a host path.
  const artifacts = selected.filter(item => isAssetObjectType(item.type));
  // A reply about a circled message, or an agent handing it on, is still about that area.
  let source: Message | undefined = message;
  for (const seen = new Set<string>(); source && !source.area && !seen.has(source.id);) {
    seen.add(source.id);
    const parent: string | undefined = source.replyTo;
    source = discussion.messages.find(item => item.id === parent);
  }
  const circled = source?.area?.objectIds.flatMap(id => view.object(id) ?? []);
  const before = new Set(discussion.messages.slice(0, discussion.messages.indexOf(message)).map(item => item.id));
  const included = new Set([origin?.id, ...selected.map(item => item.id)]);
  const prior = [...new Set([...agentTasks(board).values()]
    .filter(task => task.discussion.id === discussion.id && before.has(task.request.id))
    .flatMap(task => task.created))].filter(id => !included.has(id)).flatMap(id => view.object(id) ?? []).reverse();
  const capped = (object: BoardObject) => view.body(object, { sourceChars: MENTION_LIMITS.attachmentChars, sharedChars: MENTION_LIMITS.sharedChars });
  return fitPayload(view, {
    request: {
      id: message.id, taskId: message.id, discussionId: discussion.id, text: message.text,
      from: board.participants[message.authorId]?.name ?? 'Someone', agent: input.agentName,
      ...(handoffs > 0 && { handoffs }),
      ...(repliedTo && { replyTo: { id: repliedTo.id, text: repliedTo.text, from: board.participants[repliedTo.authorId]?.name ?? 'Someone' } }),
    },
    origin: origin ? await capped(origin) : originId === null ? null
      : { id: originId, type: discussion.origin.type, removed: true },
    selection: await view.bodies(selected.filter(item => !artifacts.includes(item)), { chars: MENTION_LIMITS.selectionChars, sharedChars: MENTION_LIMITS.sharedChars }),
    ...(source && circled && { area: { ...(source.id !== message.id && { message: source.id }), objects: circled.slice(0, MENTION_LIMITS.areaObjects).map(view.entry),
      ...(circled.length > MENTION_LIMITS.areaObjects && { more: circled.length - MENTION_LIMITS.areaObjects }) } }),
    priorObjects: await view.bodies(prior, { chars: MENTION_LIMITS.selectionChars, sharedChars: MENTION_LIMITS.sharedChars }),
    attachments: {
      items: await Promise.all(artifacts.slice(0, MENTION_LIMITS.attachments).map(capped)),
      omitted: artifacts.slice(MENTION_LIMITS.attachments).map(view.entry),
      truncated: artifacts.length > MENTION_LIMITS.attachments,
    },
    board: { title: board.title, revision: board.revision, hint: view.hint() },
  });
}

/** The payload as the prompt carries it. Escaped so text on the board can never close the context block and pose as instructions. */
export const contextJson = (payload: MentionPayload) => JSON.stringify(payload).replace(/</g, '\\u003c');

/** Keeps the payload within `payloadChars`: attachments go first, then selected bodies, then the origin's source is cut. */
function fitPayload(view: AgentBoardView, payload: MentionPayload): MentionPayload {
  const shed = (part: ContextPart) => {
    const { id } = part.items.pop() as { id: string };
    const object = view.object(id);
    if (object) part.omitted.unshift(view.entry(object));
    part.truncated = true;
  };
  for (let over = contextJson(payload).length - MENTION_LIMITS.payloadChars; over > 0; over = contextJson(payload).length - MENTION_LIMITS.payloadChars) {
    const origin = payload.origin as Record<string, unknown> | null;
    if (payload.priorObjects.items.length) shed(payload.priorObjects);
    else if (payload.attachments.items.length) shed(payload.attachments);
    else if (payload.selection.items.length) shed(payload.selection);
    else if (typeof origin?.['source'] === 'string' && origin['source']) {
      // Each source character is at least one character of JSON, so this always makes progress.
      payload.origin = { ...origin, source: capText(origin['source'], Math.max(0, origin['source'].length - over)), truncated: true };
    } else break;
  }
  return payload;
}
