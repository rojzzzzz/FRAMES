import type { Actor } from '../domain/board';
import { nameKey } from '../domain/participants';

/** Each unit in seconds, largest first; months and years are calendar averages. */
const UNITS: readonly [string, number][] = [['year', 31_557_600], ['month', 2_629_800], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60]];

/** How long ago someone was here, as their row says it; nothing when nobody recorded it. */
export function lastSeenText(lastSeen: string | undefined, now: number): string {
  if (lastSeen === undefined) return '';
  const seconds = (now - Date.parse(lastSeen)) / 1000;
  const unit = UNITS.find(([, length]) => seconds >= length);
  if (!unit) return 'just now';
  const [name, length] = unit, count = Math.floor(seconds / length);
  return `${count} ${name}${count === 1 ? '' : 's'} ago`;
}

const pastMembers = (count: number) => `${count} past member${count === 1 ? '' : 's'}`;
export const confirmQuestion = (count: number) => `Remove ${pastMembers(count)}?`;
export const removedText = (count: number) => `Removed ${pastMembers(count)}`;

/** Who was not removed because they reconnected before the removal ran. */
export function keptText(names: readonly string[]): string {
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : names[0] ?? '';
  return `${list} came back online and ${names.length > 1 ? 'were' : 'was'} kept`;
}

/**
 * Who the @ list offers for what has been typed: everyone on the member list whose name starts that way, agents first, then
 * the people online.
 */
export function mentionSuggestions(participants: Record<string, Actor>, query: string, past: ReadonlySet<string>, online: ReadonlySet<string>): Actor[] {
  const rank = (actor: Actor) => actor.kind === 'agent' ? 0 : online.has(actor.id) ? 1 : 2;
  return Object.values(participants).filter(p => !past.has(p.id) && nameKey(p.name).startsWith(nameKey(query)) && p.name !== query)
    .sort((a, b) => rank(a) - rank(b)).slice(0, 8);
}

/** How one @ option shows whether that person is here, and what it is then called. An empty `online` means nobody knows. */
export function mentionPresence(actor: Actor, online: ReadonlySet<string>): { state?: 'online' | 'offline'; label?: string } {
  if (actor.kind === 'agent' || !online.size) return {};
  return online.has(actor.id) ? { state: 'online', label: `${actor.name}, online` } : { state: 'offline' };
}
