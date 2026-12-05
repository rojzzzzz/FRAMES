import type { Actor } from './board.ts';

/** The icon packs participants choose from, in the order new participants receive them. */
export const ICON_PACKS = [
  { id: 'stamps', name: 'Stamps', icons: ['star', 'bolt', 'spiral', 'comet', 'moon', 'mushroom', 'mountains', 'clover', 'wave', 'domino'] },
  { id: 'faces', name: 'Faces', icons: ['wink', 'tongue', 'surprise', 'shy'] },
] as const;
export type IconPack = typeof ICON_PACKS[number]['id'];
/** Every icon ID, such as `stamps/star`, in pack order. */
export const ICONS: readonly string[] = ICON_PACKS.flatMap(pack => pack.icons.map(icon => `${pack.id}/${icon}`));

export const isIcon = (icon: unknown): icon is string => typeof icon === 'string' && ICONS.includes(icon);
export const packOf = (icon: string): IconPack | undefined => ICON_PACKS.find(pack => icon.startsWith(`${pack.id}/`))?.id;

/** Who holds `icon` other than `participantId`, if anyone. */
export const holderOf = (participants: Record<string, Actor>, icon: string, participantId?: string): Actor | undefined =>
  Object.values(participants).find(p => p.id !== participantId && p.icon === icon);

/** Why `participantId` cannot take `icon`, or undefined when they can. */
export function iconProblem(participants: Record<string, Actor>, participantId: string, icon: unknown): string | undefined {
  if (!isIcon(icon)) return 'Choose one of the board icons.';
  if (holderOf(participants, icon, participantId)) return 'Someone on this board already has that icon.';
}

/** The first icon nobody holds, or undefined when every icon is taken. */
export const freeIcon = (participants: Record<string, Actor>): string | undefined =>
  ICONS.find(icon => !holderOf(participants, icon));

/**
 * `participants` where everyone without a valid icon, or sharing one with an earlier participant, gets the next free icon.
 * Once every icon is taken, the rest have none and show their initial instead.
 */
export function withIcons(participants: Record<string, Actor>): Record<string, Actor> {
  const result: Record<string, Actor> = {}, held = new Set<string>();
  for (const actor of Object.values(participants)) if (isIcon(actor.icon) && !held.has(actor.icon)) held.add(actor.icon);
  const kept = new Set<string>();
  for (const [id, actor] of Object.entries(participants)) {
    if (isIcon(actor.icon) && !kept.has(actor.icon)) { kept.add(actor.icon); result[id] = actor; continue; }
    const icon = ICONS.find(candidate => !held.has(candidate));
    const { icon: _dropped, ...rest } = actor;
    if (icon) held.add(icon);
    result[id] = icon ? { ...rest, icon } : rest as Actor;
  }
  return result;
}
