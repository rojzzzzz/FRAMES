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

/** The first `max` entries are drawn; the rest are counted. */
export const rowOf = (list: readonly Present[], max: number) => ({ shown: list.slice(0, max), more: Math.max(0, list.length - max) });

/** What the row's button is called. */
export const rowLabel = (list: readonly Present[]) => `Online now: ${list.map(entry => entry.actor.name).join(', ')}`;

/** What one icon is called when pointed at. */
export const iconName = ({ actor, working }: Present) => working ? `${actor.name} · working` : actor.name;
