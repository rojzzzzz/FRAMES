import type { Actor, Board } from './board.ts';
import { freeIcon } from './participant-icons.ts';

export const MAX_NAME_LENGTH = 40;

/** What two names must share to be the same name: the same letters in any Unicode form and any letter case. */
export const nameKey = (name: string): string => name.normalize('NFC').toLocaleLowerCase();
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

const nameTaken = (participants: Record<string, Actor>, participantId: string, name: string): boolean =>
  Object.values(participants).some(p => p.id !== participantId && sameName(p.name, name));

function checkName(name: unknown, taken?: (name: string) => boolean): string | undefined {
  if (typeof name !== 'string' || !name.trim()) return 'Enter a name.';
  if (name !== name.trim()) return 'Names cannot start or end with a space.';
  if (name.length > MAX_NAME_LENGTH || /[@\p{Cc}]/u.test(name)) return `Names have up to ${MAX_NAME_LENGTH} characters and no @ or line breaks.`;
  if (taken?.(name)) return 'Someone on this board already has that name.';
}

/** Why `name` cannot be anyone's name, or undefined when it can. */
export const nameFormatProblem = (name: unknown): string | undefined => checkName(name);

/** Why `name` cannot be what `participantId` is called on this board, or undefined when it can. */
export function nameProblem(board: Pick<Board, 'participants'>, participantId: string, name: unknown): string | undefined {
  return checkName(name, candidate => nameTaken(board.participants, participantId, candidate));
}

/**
 * What the agent `participantId` is called on this board. It keeps the name it joined with; otherwise `name`,
 * marked "(agent)" and numbered when someone already has it, so an agent always joins.
 */
export function agentName(participants: Record<string, Actor>, participantId: string, name: string): string {
  const known = participants[participantId]?.name;
  if (known) return known;
  if (!nameTaken(participants, participantId, name)) return name;
  for (let number = 1; ; number++) {
    const mark = number === 1 ? ' (agent)' : ` (agent ${number})`;
    const candidate = name.slice(0, MAX_NAME_LENGTH - mark.length).trimEnd() + mark;
    if (!nameTaken(participants, participantId, candidate)) return candidate;
  }
}

/** A new participant: a person named after the next free Collaborator number unless given a profile, holding the icon it brings, else the first free one. */
export function admit(participants: Record<string, Actor>, participantId: string, profile?: Pick<Actor, 'name' | 'kind' | 'icon'>): Actor {
  let number = Object.keys(participants).length;
  while (nameTaken(participants, participantId, `Collaborator ${number}`)) number++;
  const icon = profile?.icon ?? freeIcon(participants);
  return { id: participantId, ...(profile ?? { name: `Collaborator ${number}`, kind: 'human' as const }), ...(icon ? { icon } : {}) };
}

/** `participants` with `participantId` called `name`, adding them if they have not saved anything yet. */
export const withName = (participants: Record<string, Actor>, participantId: string, name: string): Record<string, Actor> =>
  ({ ...participants, [participantId]: { ...(participants[participantId] ?? { id: participantId, kind: 'human' }), name } });
/** `participants` with `participantId` holding `icon`, adding them if they have not saved anything yet. */
export const withIcon = (participants: Record<string, Actor>, participantId: string, icon: string): Record<string, Actor> =>
  ({ ...participants, [participantId]: { ...(participants[participantId] ?? { id: participantId, name: '', kind: 'human' }), icon } });
type NameHistory = Pick<Board, 'participants' | 'history'>;
/** The names each participant has given up, oldest first, per history. A board only ever adds to its history, so the length says when to read it again. */
const formerNames = new WeakMap<NameHistory['history'], { length: number; names: Map<string, string[]> }>();
function formerNamesOf(history: NameHistory['history']): Map<string, string[]> {
  const known = formerNames.get(history);
  if (known?.length === history.length) return known.names;
  const names = new Map<string, string[]>();
  for (const entry of history) for (const e of entry.effects) {
    if (e.target !== 'participant' || e.field !== undefined || typeof e.before.value !== 'string') continue;
    const had = names.get(e.participantId);
    if (had) had.push(e.before.value); else names.set(e.participantId, [e.before.value]);
  }
  formerNames.set(history, { length: history.length, names });
  return names;
}
/** Every name a participant has had on this board, current first. */
export function namesOf(board: NameHistory, participantId: string): string[] {
  return [...new Set([board.participants[participantId]?.name ?? '', ...formerNamesOf(board.history).get(participantId) ?? []])].filter(Boolean);
}

const nameContinues = /[\p{L}\p{N}_]/u;
/** The participant `text` addresses as `@Name` at index `at`. A longer name wins over a shorter one it starts with. */
export function mentionAt(text: string, at: number, actors: Actor[]): Actor | undefined {
  if (text[at] !== '@') return undefined;
  return [...actors].sort((a, b) => b.name.length - a.name.length)
    .find(a => text.startsWith(a.name, at + 1) && !nameContinues.test(text[at + 1 + a.name.length] ?? ''));
}

/**
 * Participants a text addresses as `@Name`, in the order they appear. An `@` that follows a letter or digit, as in an address, addresses no one.
 * A mention is case-sensitive; those in `anyCase` are also found in other letter cases where no one matches exactly.
 */
export function mentionsIn(text: string, participants: Record<string, Actor>, anyCase: readonly Actor[] = []): string[] {
  const actors = Object.values(participants), found: string[] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const typed = () => anyCase.map(a => ({ ...a, name: text.slice(at + 1, at + 1 + a.name.length) })).filter((a, i) => sameName(a.name, anyCase[i]!.name));
    const actor = nameContinues.test(text[at - 1] ?? '') ? undefined : mentionAt(text, at, actors) ?? mentionAt(text, at, typed());
    if (actor && !found.includes(actor.id)) found.push(actor.id);
  }
  return found;
}
