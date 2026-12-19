import type { CSSProperties } from 'react';
import type { BoardObject, Geometry } from '../domain/board';
import { linkEmbedUrl, youtubeLink } from '../domain/link-embed';
import type { ResizeRule } from './geometry';

/** The bar over a live card's embed, and the title row under a YouTube card's picture or player. Their heights are the card's own. */
const LIVE_BAR = 40, YOUTUBE_INFO = 67;
/** The same two heights for the stylesheet, so the box the board computes and the card it draws cannot drift apart. */
export const CHROME_HEIGHTS = { '--link-bar': `${LIVE_BAR}px`, '--youtube-info': `${YOUTUBE_INFO}px` } as CSSProperties;
const LIVE_MIN_WIDTH = 320, LIVE_MIN_EMBED_HEIGHT = 200, LIVE_DEFAULT_WIDTH = 500, LIVE_DEFAULT_EMBED_HEIGHT = 276;
const VIDEO_ORIGINS = ['https://www.youtube.com', 'https://player.vimeo.com', 'https://www.loom.com'];
const SIXTEEN_BY_NINE = { width: 16, height: 9 };

/** How a link draws: a YouTube card, another video provider, any other embed, or a preview that never opens live. */
type LinkLayout = 'youtube' | 'video' | 'embed' | 'page';
function linkLayout(address: string): LinkLayout {
  if (youtubeLink(address)) return 'youtube';
  const embed = linkEmbedUrl(address);
  if (!embed) return 'page';
  return VIDEO_ORIGINS.some(origin => embed.startsWith(`${origin}/`)) ? 'video' : 'embed';
}
/** A YouTube card this wide for its height lays out as one compact row. */
export const compactYouTube = ({ width, height }: Geometry) => width >= height * 2.5;

const addressOf = (object: BoardObject) => typeof object.content.url === 'string' ? object.content.url : '';
const videoHeight = (width: number, chrome: number) => Math.round(chrome + width * SIXTEEN_BY_NINE.height / SIXTEEN_BY_NINE.width);

/**
 * The box a link shows in this browser: the one frame, handles and connectors use. A card that is not live shows its saved geometry. A live video is 16:9
 * under its own chrome. Live and too small to use, it opens at 500 wide until someone resizes it; resizing saves the new geometry for everyone.
 */
export function linkBox(object: BoardObject, live: boolean): Geometry {
  const g = object.geometry, layout = linkLayout(addressOf(object));
  if (!live || layout === 'page') return g;
  if (layout === 'embed') return g.width < LIVE_MIN_WIDTH || g.height < LIVE_MIN_EMBED_HEIGHT
    ? { ...g, width: LIVE_DEFAULT_WIDTH, height: LIVE_DEFAULT_EMBED_HEIGHT } : g;
  const chrome = layout === 'youtube' ? YOUTUBE_INFO : LIVE_BAR, width = g.width < LIVE_MIN_WIDTH ? LIVE_DEFAULT_WIDTH : g.width;
  return { ...g, width, height: videoHeight(width, chrome) };
}

/** What a corner drag may do to the box a link shows. */
export function resizeRule(object: BoardObject, live: boolean): ResizeRule {
  const layout = linkLayout(addressOf(object)), box = linkBox(object, live);
  if (live && layout !== 'page') return layout === 'embed' ? { minWidth: LIVE_MIN_WIDTH, minHeight: LIVE_MIN_EMBED_HEIGHT }
    : { minWidth: LIVE_MIN_WIDTH, minHeight: 0, lock: { chrome: layout === 'youtube' ? YOUTUBE_INFO : LIVE_BAR, ...SIXTEEN_BY_NINE } };
  if (layout !== 'youtube') return { minWidth: 220, minHeight: 180 };
  return compactYouTube(box) ? { minWidth: 160, minHeight: 49, lock: { chrome: 0, width: box.width, height: box.height } }
    : { minWidth: 240, minHeight: 0, lock: { chrome: YOUTUBE_INFO, ...SIXTEEN_BY_NINE } };
}
