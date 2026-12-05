import type { CSSProperties } from 'react';
import type { Actor } from '../domain/board';

const files = import.meta.glob<string>('./assets/participant-icons/*/*.png', { eager: true, query: '?url', import: 'default' });
/** The image for an icon ID such as `stamps/star`, or undefined for an icon this version does not have. */
export const iconUrl = (icon: string | undefined): string | undefined => icon ? files[`./assets/participant-icons/${icon}.png`] : undefined;

/**
 * A participant's icon in a circle; someone without one shows their initial. Decorative beside the name it accompanies,
 * so it is drawn without text content and never changes the text of its line.
 */
export function ParticipantIcon({ actor, size = 'small' }: { actor: Actor | undefined; size?: 'small' | 'large' }) {
  const url = iconUrl(actor?.icon);
  return <span className={`participant-icon ${size}`} aria-hidden="true" data-icon={url ? actor?.icon : undefined}
    data-initial={url ? undefined : [...(actor?.name.trim() || '?')][0].toLocaleUpperCase()}
    style={url ? { '--icon-image': `url("${url}")` } as CSSProperties : undefined}/>;
}
