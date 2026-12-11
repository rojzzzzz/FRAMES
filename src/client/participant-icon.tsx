import type { CSSProperties } from 'react';
import type { Actor } from '../domain/board';
import { iconAssetId } from '../domain/participant-icons';
import { assetUrl } from './board-assets';

const files = import.meta.glob<string>('./assets/participant-icons/*/*.png', { eager: true, query: '?url', import: 'default' });
/** The image for an icon ID such as `stamps/star`, or undefined for an icon this version does not have. */
export const iconUrl = (icon: string | undefined): string | undefined => icon ? files[`./assets/participant-icons/${icon}.png`] : undefined;

/**
 * A participant's icon in a circle; someone without one shows their initial. Decorative beside the name it accompanies,
 * so it is drawn without text content and never changes the text of its line.
 */
export function ParticipantIcon({ actor, size = 'small', preview }: { actor: Actor | undefined; size?: 'small' | 'large'; preview?: string | undefined }) {
  const assetId = iconAssetId(actor?.icon);
  const url = preview ?? (assetId ? assetUrl(assetId) : iconUrl(actor?.icon));
  return <span className={`participant-icon ${size}`} aria-hidden="true" data-icon={url ? actor?.icon : undefined}
    data-image={preview || assetId ? true : undefined}
    data-initial={url ? undefined : ([...(actor?.name.trim() || '?')].at(0) ?? '?').toLocaleUpperCase()}
    style={url ? { '--icon-image': `url("${url}")` } as CSSProperties : undefined}/>;
}
