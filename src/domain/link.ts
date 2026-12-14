import { ASSET_ID_PATTERN } from './board-model.ts';
import { isRecord } from './validation.ts';

export const MAX_LINK_LENGTH = 2048;
export const LINK_STATUSES = ['ready', 'sign-in', 'unavailable'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];
/** What the host saved about a link: `ready` has a preview, `sign-in` needs the viewer's login, `unavailable` could not be read. */
export type LinkPreview = { status: LinkStatus; site: string; description?: string; image?: string; icon?: string };
const MAX_SITE_LENGTH = 120, MAX_DESCRIPTION_LENGTH = 500;

/** Whether `value` is a saved link address: `http` or `https`, on one line, of a sensible length. */
export function isLinkAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_LINK_LENGTH || /[\s\p{Cc}]/u.test(value)) return false;
  const url = URL.parse(value);
  return url !== null && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
}
/** The address a person typed, pasted or dropped: `https://` is assumed for a bare `host.tld/path`. Undefined when it is not a web address. */
export function parseLinkUrl(typed: string): string | undefined {
  const text = typed.trim();
  if (!text || text.length > MAX_LINK_LENGTH || /[\s\p{Cc}]/u.test(text)) return undefined;
  const address = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[^/?#.]+\.[^/?#]*[^/?#.]/.test(text.split(/[/?#]/, 1)[0]!) ? `https://${text}` : undefined;
  const url = address === undefined ? null : URL.parse(address);
  return url && isLinkAddress(url.href) ? url.href : undefined;
}
/** The site an address belongs to, as people name it: the host without `www.`. */
export function linkHost(address: string): string {
  return (URL.parse(address)?.hostname ?? address).replace(/^www\./, '');
}

export type LinkKind = { label: string; art: 'doc' | 'sheet' | 'slides' | 'generic' };
const KINDS: { host: RegExp; path?: RegExp; kind: LinkKind }[] = [
  { host: /^docs\.google\.com$/, path: /^\/document\//, kind: { label: 'Google Doc', art: 'doc' } },
  { host: /^docs\.google\.com$/, path: /^\/spreadsheets\//, kind: { label: 'Google Sheet', art: 'sheet' } },
  { host: /^docs\.google\.com$/, path: /^\/presentation\//, kind: { label: 'Google Slides', art: 'slides' } },
  { host: /^docs\.google\.com$/, path: /^\/forms\//, kind: { label: 'Google Form', art: 'generic' } },
  { host: /^drive\.google\.com$/, kind: { label: 'Google Drive file', art: 'generic' } },
  { host: /^(?:[a-z]+\.)?figma\.com$/, kind: { label: 'Figma file', art: 'generic' } },
  { host: /^(?:[a-z]+\.)?notion\.(?:so|site)$/, kind: { label: 'Notion page', art: 'generic' } },
];
/** The kind of page an address names, when its host and path say so; used for a page that needs sign-in. */
export function linkKind(address: string): LinkKind | undefined {
  const url = URL.parse(address);
  return url ? KINDS.find(({ host, path }) => host.test(url.hostname) && (!path || path.test(url.pathname)))?.kind : undefined;
}

/** Whether `value` is a preview as saved on a link card. */
export function isLinkPreview(value: unknown): value is LinkPreview {
  if (!isRecord(value)) return false;
  const { status, site, description, image, icon } = value;
  const file = (id: unknown) => id === undefined || (typeof id === 'string' && ASSET_ID_PATTERN.test(id));
  return LINK_STATUSES.some(known => known === status) && typeof site === 'string' && site.length > 0 && site.length <= MAX_SITE_LENGTH &&
    (description === undefined || (typeof description === 'string' && description.length <= MAX_DESCRIPTION_LENGTH)) && file(image) && file(icon);
}
