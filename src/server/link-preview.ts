import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup as resolveName } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { ASSET_TYPES, isImageType, type NewAsset } from '../domain/board.ts';
import { isLinkAddress, linkHost, linkKind, type LinkPreviewResult } from '../domain/link.ts';
import { decodeHtml } from './html-preview.ts';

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
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) BLOCKED.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) BLOCKED.addSubnet(network, prefix, 'ipv6');
/** The IPv4 address an IPv6 address carries (mapped, compatible, NAT64 or 6to4), if any. */
function embeddedV4(address: string): string | undefined {
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  const head = dotted ? `${dotted[1]}0:0` : address;
  const [left = '', right = ''] = head.split('::');
  const part = (text: string) => (text === '' ? [] : text.split(':').map(group => parseInt(group, 16)));
  const groups = head.includes('::') ? [...part(left), ...Array<number>(8 - part(left).length - part(right).length).fill(0), ...part(right)] : part(head);
  if (groups.length !== 8) return undefined;
  const octets = (high: number, low: number) => [high >> 8, high & 255, low >> 8, low & 255];
  const tail = dotted ? dotted[2]!.split('.').map(Number) : octets(groups[6]!, groups[7]!);
  if (groups.slice(0, 5).every(group => group === 0) && (groups[5] === 0 || groups[5] === 0xffff)) return tail.join('.');
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every(group => group === 0)) return tail.join('.');
  if (groups[0] === 0x2002) return octets(groups[1]!, groups[2]!).join('.');
  return undefined;
}
/** Whether `address` is loopback, link-local, private, shared, multicast or unspecified, written as IPv4 or IPv6 (also IPv4 carried inside IPv6). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 4) return BLOCKED.check(address, 'ipv4');
  const v4 = embeddedV4(address);
  return BLOCKED.check(address, 'ipv6') || (v4 !== undefined && BLOCKED.check(v4, 'ipv4'));
}

const DEFAULT_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 512 * 1024, MAX_IMAGE_BYTES = 5 * 1024 * 1024;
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
    const limit = headOnly ? MAX_PAGE_BYTES : MAX_IMAGE_BYTES;
    if (!headOnly && Number(response.headers['content-length'] ?? 0) > limit) { response.destroy(); throw new Refused('Too large.'); }
    const chunks: Buffer[] = [];
    let size = 0, tail = '';
    for await (const chunk of response as AsyncIterable<Buffer>) {
      chunks.push(chunk); size += chunk.length;
      if (!headOnly) { if (size > limit) { response.destroy(); throw new Refused('Too large.'); } continue; }
      // A page's description lives in its head, so reading stops there, or at a size limit.
      tail = (tail + chunk.toString('latin1')).slice(-(chunk.length + 8));
      if (/<\/head\s*>/i.test(tail) || size > limit) { response.destroy(); break; }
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
    if (page.status === 401 || page.status === 403 || SIGN_IN_HOST.test(final) && final !== host || SIGN_IN_PATH.test(new URL(page.url).pathname) && !SIGN_IN_PATH.test(new URL(address).pathname)) {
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
    // Some sites use their icon as the cover. Share only this fetch, so a refresh still sees new bytes.
    const cover = picture(meta.image, 'preview');
    const samePicture = meta.image && meta.icon && URL.canParse(meta.image, page.url) && URL.canParse(meta.icon, page.url)
      && new URL(meta.image, page.url).href === new URL(meta.icon, page.url).href;
    const [image, icon] = await Promise.all([cover, samePicture ? cover : picture(meta.icon, 'icon')]);
    return { text: meta.title ?? host, status: 'ready', site: meta.site ?? host, ...(meta.description && { description: meta.description }), ...(image && { image }), ...(icon && { icon }) };
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof Error)) throw error;
    return unavailable;
  }
}
