/**
 * Which link cards open live, and how: the address of each allowlisted provider's own embed.
 * The board page may frame only these origins (ADR 0008); every other site stays a preview card.
 */
export const EMBED_ORIGINS = ['https://www.youtube.com', 'https://player.vimeo.com', 'https://www.loom.com', 'https://embed.figma.com',
  'https://www.google.com', 'https://miro.com'] as const;

const YOUTUBE_ID = /^[\w-]{11}$/;
const GOOGLE_FILE = /^\/(document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]+)/;
const FIGMA_FILE = /^\/(design|file|proto|board|slides|deck)\/[\w-]+(?:\/[^/]*)?$/;

/** Seconds from a YouTube `t` value such as `90`, `90s` or `1m30s`. */
function seconds(t: string | null): number | undefined {
  const parts = t?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!t || !parts) return undefined;
  const total = Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}
function youtubeVideo(url: URL) {
  const host = url.hostname.replace(/^(?:www|m)\./, '');
  const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
    : host === 'youtube.com' ? url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1] : undefined;
  if (!id || !YOUTUBE_ID.test(id)) return undefined;
  return { id, start: seconds(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}
function vimeo(url: URL): string | undefined {
  const [, id, hash] = (url.hostname === 'player.vimeo.com' ? url.pathname.match(/^\/video\/(\d+)()$/) : url.pathname.match(/^\/(\d+)(?:\/([\da-f]+))?\/?$/)) ?? [];
  return id ? `https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ''}` : undefined;
}
function google(url: URL): string | undefined {
  const maps = url.hostname === 'maps.google.com' ? url.pathname === '/' || url.pathname === '/maps' : /^(?:www\.)?google\.com$/.test(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname);
  if (!maps) return undefined;
  const place = url.pathname.match(/^\/maps\/(?:place|search)\/([^/@]+)/)?.[1], at = url.pathname.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/);
  const query = new URLSearchParams();
  if (place) { try { query.set('q', decodeURIComponent(place.replace(/\+/g, ' '))); } catch { return undefined; } }
  else if (url.searchParams.get('q')) query.set('q', url.searchParams.get('q')!);
  else if (at) { query.set('q', `${at[1]},${at[2]}`); if (at[3]) query.set('z', String(Math.round(Number(at[3])))); }
  else return undefined;
  query.set('output', 'embed');
  return `https://www.google.com/maps?${query}`;
}

/** `URL.parse` is missing from older browsers, and this runs while a card draws. */
function parse(address: string): URL | undefined { try { return new URL(address); } catch { return undefined; } }

/** The same video in the player and on YouTube, with the start time carried to both. */
export function youtubeLink(address: string) {
  const url = parse(address);
  const video = url && (url.protocol === 'https:' || url.protocol === 'http:') && youtubeVideo(url);
  if (!video) return undefined;
  const { id, start } = video;
  return {
    id,
    embed: `https://www.youtube.com/embed/${id}${start ? `?start=${start}` : ''}`,
    watch: `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ''}`,
  };
}

/** The card's own address when it names a Google Doc, Sheet or Slides file: these open in a new tab, never live. */
export function linkOpenUrl(address: string): string | undefined {
  const url = parse(address);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname === 'docs.google.com' && GOOGLE_FILE.test(url.pathname) ? address : undefined;
}

/** The provider's embed for a link address, or undefined when the site does not open live. */
export function linkEmbedUrl(address: string): string | undefined {
  const url = parse(address);
  if (!url || url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const host = url.hostname;
  if (/^(?:(?:www|m)\.)?youtube\.com$|^youtu\.be$/.test(host)) return youtubeLink(address)?.embed;
  if (/^(?:www\.|player\.)?vimeo\.com$/.test(host)) return vimeo(url);
  if (/^(?:www\.)?loom\.com$/.test(host)) {
    const id = url.pathname.match(/^\/(?:share|embed)\/([\da-f]+)\/?$/)?.[1];
    return id ? `https://www.loom.com/embed/${id}` : undefined;
  }
  if (/^(?:www\.)?figma\.com$/.test(host)) {
    if (!FIGMA_FILE.test(url.pathname)) return undefined;
    const query = new URLSearchParams(url.searchParams);
    query.set('embed-host', 'frames');
    return `https://embed.figma.com${url.pathname}?${query}`;
  }
  if (/^(?:www\.)?miro\.com$/.test(host)) {
    const id = url.pathname.match(/^\/app\/board\/([\w=-]+)\/?$/)?.[1];
    return id ? `https://miro.com/app/live-embed/${id}/` : undefined;
  }
  return google(url);
}
