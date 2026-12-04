import { namesOf, PENDING_AUTHOR, type Actor, type Board, type Discussion, type Message } from '../domain/board';
import { agentTaskResultPrefix } from '../domain/agent-task';
import { pendingReviews } from './agent-conflicts';

const nameContinues = /[\p{L}\p{N}_]/u;
/** The participant `text` addresses as `@Name` at index `at`. A longer name wins over a shorter one it starts with. */
function mentionAt(text: string, at: number, actors: Actor[]): Actor | undefined {
  if (text[at] !== '@') return undefined;
  return [...actors].sort((a, b) => b.name.length - a.name.length)
    .find(a => text.startsWith(a.name, at + 1) && !nameContinues.test(text[at + 1 + a.name.length] ?? ''));
}

/** Participants a text addresses as `@Name`, in the order they appear. */
export function mentionsIn(text: string, participants: Record<string, Actor>): string[] {
  const actors = Object.values(participants), found: string[] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const actor = mentionAt(text, at, actors);
    if (actor && !found.includes(actor.id)) found.push(actor.id);
  }
  return found;
}

export type MessagePart = { text: string; mention?: string };
/** A message split into plain text and the mentions it saved, each shown with the person's current name. */
export function messageParts(message: Message, board: Pick<Board, 'participants' | 'history'>): MessagePart[] {
  // A message may address someone by any name they have had, so each mentioned person is matched under all of them.
  const addressable = message.mentions.filter(id => board.participants[id]).flatMap(id => namesOf(board, id).map(name => ({ ...board.participants[id], name })));
  const parts: MessagePart[] = [];
  let plain = '', i = 0;
  while (i < message.text.length) {
    const actor = mentionAt(message.text, i, addressable);
    if (!actor) { plain += message.text[i++]; continue; }
    if (plain) parts.push({ text: plain }); plain = '';
    parts.push({ text: `@${board.participants[actor.id].name}`, mention: actor.id }); i += actor.name.length + 1;
  }
  if (plain) parts.push({ text: plain });
  return parts;
}

/** Discussions started from an object, oldest first. */
export const discussionsOf = (board: Board, objectId: string | null): Discussion[] => board.discussions.filter(d => d.origin.objectId === objectId);
const nothing: ReadonlySet<string> = new Set();
/** The cleared messages to leave out of view: not a request whose agent change is undecided, nor the request someone opened and its answer. */
export function hiddenMessages(board: Board, cleared: ReadonlySet<string>, requested?: string): ReadonlySet<string> {
  if (!cleared.size) return nothing;
  const hidden = new Set(cleared);
  for (const { requestId } of pendingReviews(board).values()) hidden.delete(requestId);
  if (requested) {
    hidden.delete(requested);
    for (const entry of board.history) if (entry.taskId === requested && entry.id.startsWith(agentTaskResultPrefix)) hidden.delete(entry.id);
  }
  return hidden;
}

/** Every message about an object in the order they were written; unsaved ones come last. */
export const messagesOf = (board: Board, objectId: string | null): Message[] => discussionsOf(board, objectId).flatMap(d => d.messages)
  .map((message, index) => ({ message, index }))
  .sort((a, b) => Number(a.message.authorId === PENDING_AUTHOR) - Number(b.message.authorId === PENDING_AUTHOR) || a.message.createdAt.localeCompare(b.message.createdAt) || a.index - b.index)
  .map(({ message }) => message);
export const messageCount = (board: Board, objectId: string | null, hidden = nothing) => discussionsOf(board, objectId).reduce((n, d) => n + d.messages.filter(m => !hidden.has(m.id)).length, 0);

export function generatedObjectSources(board: Board) {
  const sources = new Map<string, { objectId: string | null; requestId: string }>();
  if (!board.discussions.length) return sources;
  const origins = new Map(board.discussions.flatMap(d => d.messages.map(m => [m.id, d.origin.objectId] as const)));
  for (const entry of board.history) {
    // Writes for a request carry its task ID, whether FRAMES relayed them or the agent used its own board tools.
    if (!entry.taskId || entry.id.startsWith(agentTaskResultPrefix)) continue;
    const objectId = origins.get(entry.taskId);
    if (objectId === undefined) continue;
    for (const effect of entry.effects) {
      if (effect.target === 'object' && effect.objectId && !effect.before.exists && effect.after.exists) {
        sources.set(effect.objectId, { objectId, requestId: entry.taskId });
      }
    }
  }
  return sources;
}

/** Who removed a discussion's origin, when, and the text it held, from the board history; undefined while it is on the board. */
export function originRemoval(board: Board, discussion: Discussion): { by: string; at: string; text: string } | undefined {
  const { objectId, incarnation } = discussion.origin;
  if (board.objects.some(o => o.id === objectId)) return undefined;
  for (const entry of [...board.history].reverse()) for (const effect of entry.effects) {
    if (effect.target === 'object' && effect.objectId === objectId && !effect.after.exists && (effect.incarnation ?? incarnation) === incarnation) {
      const before = effect.before.value as { content?: { text?: unknown } } | undefined;
      return { by: entry.actorId, at: entry.timestamp, text: typeof before?.content?.text === 'string' ? before.content.text : '' };
    }
  }
  return { by: '', at: '', text: '' };
}
