import type { Actor, Board, Discussion, Message } from '../domain/board';

const nameContinues = /[\p{L}\p{N}_]/u;
/** Participants a text addresses as `@Name`, in the order they appear. A longer name wins over a shorter one it starts with. */
export function mentionsIn(text: string, participants: Record<string, Actor>): string[] {
  const actors = Object.values(participants).sort((a, b) => b.name.length - a.name.length), found: string[] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const actor = actors.find(a => text.startsWith(a.name, at + 1) && !nameContinues.test(text[at + 1 + a.name.length] ?? ''));
    if (actor && !found.includes(actor.id)) found.push(actor.id);
  }
  return found;
}

/** A message split into plain text and the mentions it saved, so mentions keep pointing at their participant. */
export function messageParts(message: Message, participants: Record<string, Actor>): ({ text: string } | { text: string; mention: string })[] {
  const names = message.mentions.map(id => participants[id]).filter((a): a is Actor => !!a).sort((a, b) => b.name.length - a.name.length);
  const parts: ({ text: string } | { text: string; mention: string })[] = [];
  let plain = '', i = 0;
  while (i < message.text.length) {
    const actor = message.text[i] === '@' ? names.find(a => message.text.startsWith(a.name, i + 1) && !nameContinues.test(message.text[i + 1 + a.name.length] ?? '')) : undefined;
    if (!actor) { plain += message.text[i++]; continue; }
    if (plain) parts.push({ text: plain }); plain = '';
    parts.push({ text: `@${actor.name}`, mention: actor.id }); i += actor.name.length + 1;
  }
  if (plain) parts.push({ text: plain });
  return parts;
}

/** Discussions started from an object, oldest first. */
export const discussionsOf = (board: Board, objectId: string): Discussion[] => board.discussions.filter(d => d.origin.objectId === objectId);

/** Who removed a discussion's origin and when, from the board history, or undefined while it is on the board. */
export function originRemoval(board: Board, discussion: Discussion): { by: string; at: string; text: string } | undefined {
  if (board.objects.some(o => o.id === discussion.origin.objectId)) return undefined;
  for (const entry of board.history) for (const effect of entry.effects) {
    if (effect.target === 'object' && effect.objectId === discussion.origin.objectId && !effect.after.exists) {
      const before = effect.before.value as { content?: { text?: unknown } } | undefined;
      return { by: entry.actorId, at: entry.timestamp, text: typeof before?.content?.text === 'string' ? before.content.text : '' };
    }
  }
  return { by: '', at: '', text: '' };
}
