import { ASSET_ID_PATTERN, type NewAsset } from './board-model.ts';
import { isRecord } from './validation.ts';

/** What the host answers for a link address: the card's title and preview, with its pictures already stored as files. */
export type LinkPreviewResult = Omit<LinkPreview, 'image' | 'icon'> & { text: string; image?: NewAsset; icon?: NewAsset };
const MAX_LINK_LENGTH = 2048;
/** The longest title of a link card, as the host's preview saves it. */
export const MAX_LINK_TITLE_LENGTH = 200;
const LINK_STATUSES = ['ready', 'sign-in', 'unavailable'] as const;
type LinkStatus = (typeof LINK_STATUSES)[number];
/** What the host saved about a link: `ready` has a preview, `sign-in` needs the viewer's login, `unavailable` could not be read. */
export type LinkPreview = { status: LinkStatus; site: string; description?: string; image?: string; icon?: string; channel?: string; durationSeconds?: number };
const MAX_SITE_LENGTH = 120, MAX_DESCRIPTION_LENGTH = 500;
export const MAX_CHANNEL_LENGTH = 200;

export function isVideoDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** Whether `value` is a saved link address: `http` or `https`, on one line, of a sensible length. */
export function isLinkAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_LINK_LENGTH || /[\s\p{Cc}]/u.test(value)) return false;
  const url = URL.parse(value);
  return url !== null && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' && url.username === '' && url.password === '';
}
/** The address a person typed, pasted or dropped: `https://` is assumed for a bare `host.tld/path`. Undefined when it is not a web address. */
export function parseLinkUrl(typed: string): string | undefined {
  const text = typed.trim();
  if (!text || text.length > MAX_LINK_LENGTH || /[\s\p{Cc}]/u.test(text)) return undefined;
  const address = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[^/?#.]+\.[^/?#]*[^/?#.]/.test(text.split(/[/?#]/, 1)[0]!) ? `https://${text}` : undefined;
  const url = address === undefined ? null : URL.parse(address);
  return url && isLinkAddress(url.href) ? url.href : undefined;
}
/** An address pasted on the canvas: the whole text must be one web address that names its scheme, so ordinary text stays text. */
export function pastedLinkUrl(pasted: string): string | undefined {
  return /^https?:\/\//i.test(pasted.trim()) ? parseLinkUrl(pasted) : undefined;
}
/** An address dropped on the canvas: the first entry of the dropped URI list, else the dropped text. */
export function droppedLinkUrl(uriList: string, text: string): string | undefined {
  const first = uriList.split(/\r?\n/).find(line => line.trim() && !line.startsWith('#'));
  return pastedLinkUrl(first ?? text);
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
  const { status, site, description, image, icon, channel, durationSeconds } = value;
  const file = (id: unknown) => id === undefined || (typeof id === 'string' && ASSET_ID_PATTERN.test(id));
  return LINK_STATUSES.some(known => known === status) && typeof site === 'string' && site.length > 0 && site.length <= MAX_SITE_LENGTH &&
    (description === undefined || (typeof description === 'string' && description.length <= MAX_DESCRIPTION_LENGTH)) && file(image) && file(icon) &&
    (channel === undefined || (typeof channel === 'string' && channel.length <= MAX_CHANNEL_LENGTH && !!channel.trim())) &&
    (durationSeconds === undefined || isVideoDuration(durationSeconds));
}

/** What a link card an agent adds holds: the address, a title (the site when none is given) and no fetched preview, which only a person's Refresh makes. */
export function unfetchedLinkContent(address: string, title?: string): { text: string; url: string; preview: LinkPreview } {
  const site = linkHost(address).slice(0, MAX_SITE_LENGTH);
  return { text: title || site, url: address, preview: { status: 'unavailable', site } };
}
