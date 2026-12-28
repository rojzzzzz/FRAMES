import type { Actor } from '../domain/board';

/** One icon of the top bar's row. */
export type Present = { actor: Actor; working: boolean };

/**
 * Who the top bar shows as here: the agents working now, then the other people with the board open, in the order the host
 * gave (latest arrival first). The viewer has their own icon already.
 */
export function presentNow(participants: Record<string, Actor>, online: ReadonlySet<string>, me: string, working: readonly Actor[]): Present[] {
  const people = [...online].flatMap(id => { const actor = participants[id]; return actor?.kind === 'human' && id !== me ? [{ actor, working: false }] : []; });
  return [...working.map(actor => ({ actor, working: true })), ...people];
}

/** An entry as the row draws it: here, or on its way out. */
export type Drawn = Present & { leaving?: boolean };
/** An icon whose person or agent left, with the ids that were drawn after it. */
export type Left = Present & { after: readonly string[] };

/** Which of the icons `drawn` before are gone from `list`. One that only moved into the count is still here. */
export function leftRow(drawn: readonly Present[], list: readonly Present[]): Left[] {
  const here = new Set(list.map(entry => entry.actor.id));
  return drawn.flatMap((entry, at) => here.has(entry.actor.id) ? [] : [{ ...entry, after: drawn.slice(at + 1).map(next => next.actor.id) }]);
}

/**
 * The icons of `shown` with those that left back where they were. The ones that stay keep their order, since the page
 * replays the animation of an element it has to move.
 */
export function drawnRow(shown: readonly Present[], left: readonly Left[]): Drawn[] {
  const drawn: Drawn[] = [...shown];
  // Last first, so an icon finds the ones that left after it already in place.
  for (const { after, ...entry } of [...left].reverse()) {
    if (drawn.some(other => other.actor.id === entry.actor.id)) continue;
    const next = drawn.findIndex(other => after.includes(other.actor.id));
    drawn.splice(next < 0 ? drawn.length : next, 0, { ...entry, leaving: true });
  }
  return drawn;
}

/** The first `max` entries are drawn; the rest are counted. */
export const rowOf = (list: readonly Present[], max: number) => ({ shown: list.slice(0, max), more: Math.max(0, list.length - max) });

/** What the row's button is called. */
export const rowLabel = (list: readonly Present[]) => `Online now: ${list.map(entry => entry.actor.name).join(', ')}`;

/** What one icon is called when pointed at. */
export const iconName = ({ actor, working }: Present) => working ? `${actor.name} · working` : actor.name;
