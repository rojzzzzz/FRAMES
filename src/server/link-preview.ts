import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup as resolveName } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { ASSET_TYPES, isImageType, type NewAsset } from '../domain/board.ts';
import { isLinkAddress, linkHost, linkKind, type LinkStatus } from '../domain/link.ts';
import { decodeHtml } from './html-preview.ts';

/** What the host saves for a link: the title shown on the card and its preview, with its pictures already stored as assets. */
export type LinkPreviewResult = { text: string; status: LinkStatus; site: string; description?: string; image?: NewAsset; icon?: NewAsset };
export type SaveAsset = (bytes: Buffer, mediaType: string, name: string) => Promise<NewAsset>;
export type LinkFetchOptions = {
  /** How long the whole preview may take, in milliseconds. */
  timeoutMs?: number;
  /** The addresses a name points to. */
  lookup?: (hostname: string) => Promise<string[]>;
  /** Whether the host must not connect to `address`. */
  isBlocked?: (address: string) => boolean;
};

const BLOCKED = new BlockList();
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) BLOCKED.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) BLOCKED.addSubnet(network, prefix, 'ipv6');
/** Whether `address` is loopback, link-local, private, shared or unspecified, written as IPv4 or IPv6 (also IPv4 inside IPv6). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(address);
  if (mapped) {
    const v4 = mapped[1] ?? [parseInt(mapped[2]!, 16), parseInt(mapped[3]!, 16)].flatMap(part => [part >> 8, part & 255]).join('.');
    return BLOCKED.check(v4, 'ipv4');
  }
  return BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

const DEFAULT_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 5;
class Refused extends Error {}

type Fetched = { status: number; url: string; type: string; body: Buffer };
/**
 * One GET with the host's own address check on every connection, redirects included. A name is resolved once and the connection
 * goes to the address that was checked, so a name cannot answer differently the second time.
 */
async function get(address: string, options: Required<Pick<LinkFetchOptions, 'lookup' | 'isBlocked'>>, signal: AbortSignal, headOnly: boolean): Promise<Fetched> {
  let current = address;
  for (let hop = 0; ; hop++) {
    const url = new URL(current);
    if (!isLinkAddress(url.href)) throw new Refused('Not a web address.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && options.isBlocked(host)) throw new Refused('Private address.');
    const checked: LookupFunction = (name, lookupOptions, done) => {
      options.lookup(name).then(addresses => {
        if (!addresses.length || addresses.some(options.isBlocked)) throw new Refused('Private address.');
        const answers = addresses.map(found => ({ address: found, family: isIP(found) }));
        if (lookupOptions.all) (done as unknown as (error: null, all: typeof answers) => void)(null, answers);
        else done(null, answers[0]!.address, answers[0]!.family);
      }).catch((error: unknown) => { done(error as NodeJS.ErrnoException, '', 0); });
    };
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const call = send(url, { lookup: checked, signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FRAMES link preview)', Accept: 'text/html,image/*;q=0.8,*/*;q=0.5' } }, resolve);
      call.once('error', reject); call.end();
    });
    const status = response.statusCode ?? 0, location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.resume();
      if (hop >= MAX_REDIRECTS) throw new Refused('Too many redirects.');
      current = new URL(location, url).href; continue;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of response as AsyncIterable<Buffer>) {
      chunks.push(chunk);
      // A page's description lives in its head, so reading stops there.
      if (headOnly && /<\/head\s*>/i.test(Buffer.concat(chunks).toString('latin1'))) { response.destroy(); break; }
    }
    return { status, url: url.href, type: (response.headers['content-type'] ?? '').split(';', 1)[0]!.trim().toLowerCase(), body: Buffer.concat(chunks) };
  }
}

const SIGN_IN_HOST = /^(?:accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|[a-z0-9-]+\.okta\.com|id\.atlassian\.com|auth0\.com)$/;
const SIGN_IN_PATH = /\/(?:log-?in|sign-?in|servicelogin|signin|sso|auth)(?:[/?]|$)/i;

type Meta = { title?: string; site?: string; description?: string; image?: string; icon?: string };
const text = (value: string | undefined, max: number) => { const clean = value?.replace(/\s+/g, ' ').trim(); return clean ? clean.slice(0, max) : undefined; };
/** Reads what a page says about itself: Open Graph first, then its own title, description and icon. */
function readMeta(source: string): Meta {
  const document = parse(source), found: Record<string, string> = {}, icons: string[] = [];
  let title: string | undefined;
  const pending: DefaultTreeAdapterTypes.ParentNode[] = [document];
  while (pending.length) {
    const parent = pending.shift()!;
    for (const node of parent.childNodes) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      const attribute = (name: string) => node.attrs.find(a => a.name === name)?.value;
      if (node.tagName === 'meta') {
        const key = (attribute('property') ?? attribute('name'))?.toLowerCase(), content = attribute('content');
        if (key && content !== undefined && !(key in found)) found[key] = content;
      } else if (node.tagName === 'link' && attribute('rel')?.toLowerCase().split(/\s+/).includes('icon') && attribute('href')) icons.push(attribute('href')!);
      else if (node.tagName === 'title' && title === undefined) title = node.childNodes.map(child => defaultTreeAdapter.isTextNode(child) ? child.value : '').join('');
      if (node.tagName !== 'body') pending.push(node);
    }
  }
  return {
    ...(text(found['og:title'] ?? found['twitter:title'] ?? title, 200) && { title: text(found['og:title'] ?? found['twitter:title'] ?? title, 200)! }),
    ...(text(found['og:site_name'], 120) && { site: text(found['og:site_name'], 120)! }),
    ...(text(found['og:description'] ?? found['description'] ?? found['twitter:description'], 500) && { description: text(found['og:description'] ?? found['description'] ?? found['twitter:description'], 500)! }),
    ...((found['og:image'] ?? found['twitter:image']) && { image: (found['og:image'] ?? found['twitter:image'])! }),
    ...(icons[0] !== undefined && { icon: icons[0] }),
  };
}

/**
 * Fetches a link once and saves what a card shows. It never fails: an address the host refuses, a page that does not answer
 * in time or one that errors gives an `unavailable` card, and a page that needs sign-in gives a `sign-in` card.
 */
export async function fetchLinkPreview(address: string, save: SaveAsset, options: LinkFetchOptions = {}): Promise<LinkPreviewResult> {
  const settings = {
    lookup: options.lookup ?? (async (hostname: string) => (await resolveName(hostname, { all: true })).map(entry => entry.address)),
    isBlocked: options.isBlocked ?? isBlockedAddress,
  };
  const host = linkHost(address), unavailable: LinkPreviewResult = { text: host, status: 'unavailable', site: host };
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const page = await get(address, settings, signal, true);
    const final = linkHost(page.url), kind = linkKind(address);
    if (page.status === 401 || page.status === 403 || SIGN_IN_HOST.test(final) && final !== host || SIGN_IN_PATH.test(new URL(page.url).pathname) && final !== host) {
      return { text: kind?.label ?? host, status: 'sign-in', site: host };
    }
    if (page.status >= 400 || !page.type.includes('html')) return unavailable;
    const meta = readMeta(decodeHtml(page.body));
    const picture = async (reference: string | undefined, name: string) => {
      if (!reference) return undefined;
      try {
        const file = await get(new URL(reference, page.url).href, settings, signal, false);
        if (file.status !== 200 || !isImageType(file.type) || !Object.hasOwn(ASSET_TYPES, file.type) || !file.body.length) return undefined;
        return await save(file.body, file.type, name);
      } catch { return undefined; }
    };
    const [image, icon] = await Promise.all([picture(meta.image, 'preview'), picture(meta.icon, 'icon')]);
    return { text: meta.title ?? host, status: 'ready', site: meta.site ?? host, ...(meta.description && { description: meta.description }), ...(image && { image }), ...(icon && { icon }) };
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof Error)) throw error;
    return unavailable;
  }
}
