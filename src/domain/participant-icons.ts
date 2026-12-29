import type { Actor, NewAsset } from './board.ts';

/** The icon packs participants choose from, in the order new participants receive them. */
export const ICON_PACKS = [
  { id: 'stamps', name: 'Stamps', icons: ['star', 'bolt', 'spiral', 'comet', 'moon', 'mushroom', 'mountains', 'clover', 'wave', 'domino'] },
  { id: 'faces', name: 'Faces', icons: ['wink', 'tongue', 'surprise', 'shy'] },
] as const;
export type IconPack = typeof ICON_PACKS[number]['id'];
export const MAX_PARTICIPANT_IMAGE_BYTES = 2_000_000;
export const ICON_TOO_LARGE = 'Images can be up to 2 MB.';
export const PARTICIPANT_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

export function iconAssetId(icon: unknown): string | undefined {
  return typeof icon === 'string' ? /^asset\/([0-9a-f]{64})$/.exec(icon)?.[1] : undefined;
}

export function iconAssetProblem(asset: Pick<NewAsset, 'mediaType' | 'size'> | undefined): string | undefined {
  if (!asset || !PARTICIPANT_IMAGE_TYPES.includes(asset.mediaType)) return 'Choose a PNG, JPEG or WebP image.';
  if (asset.size > MAX_PARTICIPANT_IMAGE_BYTES) return ICON_TOO_LARGE;
}

/** Every icon ID, such as `stamps/star`, in pack order. */
export const ICONS: readonly string[] = ICON_PACKS.flatMap(pack => pack.icons.map(icon => `${pack.id}/${icon}`));

/** The logos of the agent products, outside the human icon pool: only an agent can hold one, and holding one takes nothing from people. */
export const AGENT_ICONS: Record<string, string> = { 'claude-code': 'agents/claude-code', codex: 'agents/codex' };
export const isAgentIcon = (icon: unknown): icon is string => Object.values(AGENT_ICONS).some(logo => logo === icon);

const isIcon = (icon: unknown): icon is string => ICONS.some(candidate => candidate === icon);
export const packOf = (icon: string): IconPack | undefined => ICON_PACKS.find(pack => icon.startsWith(`${pack.id}/`))?.id;

/** Who holds `icon` other than `participantId`, if anyone. */
export const holderOf = (participants: Record<string, Actor>, icon: string, participantId?: string): Actor | undefined =>
  Object.values(participants).find(p => p.id !== participantId && p.icon === icon);

/** Whether `icon` is a pack icon someone other than `participantId` holds. Uploaded images are never taken. */
export const isTaken = (participants: Record<string, Actor>, icon: unknown, participantId: string): boolean =>
  isIcon(icon) && !!holderOf(participants, icon, participantId);

/** Why `participantId` cannot take `icon`, or undefined when they can. */
export function iconProblem(participants: Record<string, Actor>, participantId: string, icon: unknown): string | undefined {
  if (iconAssetId(icon)) return undefined;
  if (isAgentIcon(icon) && participants[participantId]?.kind === 'agent') return undefined;
  if (!isIcon(icon)) return 'Choose one of the board icons.';
  if (isTaken(participants, icon, participantId)) return 'Someone on this board already has that icon.';
}

/** The first icon nobody holds, or undefined when every icon is taken. */
export const freeIcon = (participants: Record<string, Actor>): string | undefined =>
  ICONS.find(icon => !holderOf(participants, icon));

/**
 * `participants` where everyone without an icon, or sharing a pack icon with an earlier participant, gets the next free icon.
 * An icon this version does not know, such as one from a newer pack, is kept and shows the initial.
 * Once every icon is taken, the rest have none and show their initial instead.
 */
export function withIcons(participants: Record<string, Actor>): Record<string, Actor> {
  const result: Record<string, Actor> = {};
  const held = new Set(Object.values(participants).map(actor => actor.icon));
  const kept = new Set<string>();
  for (const [id, actor] of Object.entries(participants)) {
    // Uploaded pictures, agent logos and future packs are all outside the shared pool.
    if (typeof actor.icon === 'string' && actor.icon.length > 0 && !isIcon(actor.icon)) { result[id] = actor; continue; }
    if (isIcon(actor.icon) && !kept.has(actor.icon)) { kept.add(actor.icon); result[id] = actor; continue; }
    const icon = ICONS.find(candidate => !held.has(candidate));
    if (icon) {
      held.add(icon);
      result[id] = { ...actor, icon };
    } else {
      const { icon: _dropped, ...rest } = actor;
      result[id] = rest;
    }
  }
  return result;
}
