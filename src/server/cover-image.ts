import type sharp from 'sharp';
export type Cover = { bytes: Buffer; mediaType: string };
type Engine = typeof sharp;

/**
 * The most a card ever draws of a cover: the default card's picture area (240 x 189) at the board's largest zoom (2.5) on a 2x screen.
 * A cover fills that box, so it is saved no smaller than this and never larger than the picture came.
 */
const LARGEST_VIEW = { width: 1200, height: 945 };
/** Larger pictures are refused: decoding one takes more memory than a preview is worth. */
const MAX_PIXELS = 50_000_000;
/** A smaller version replaces the original only when it saves this share and this many bytes, so a picture that is already lean stays as sent. */
const MIN_SAVING = 0.1, MIN_SAVED_BYTES = 1024;
/** Quality 80 looks the same as the original at the card's largest size; effort 2 is about as small as effort 4 on photos in under two thirds of the time. */
const QUALITY = 80, EFFORT = 2;
const REDRAWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

let engine: Promise<Engine> | undefined;
/** The image library, loaded on first use. Where its native part is missing, covers are saved as the site sent them. */
const loadEngine = (): Promise<Engine> => engine ??= import('sharp').then(module => module.default);

/**
 * Prepares a downloaded cover for saving: scaled down to what the largest view of a card needs and never enlarged, as WebP (which keeps transparency),
 * turned the way its camera said. It comes back unchanged when the picture is animated or an SVG (they would lose what makes them
 * work), when the smaller version saves under 10% or 1 KB, or when the image library cannot load. It comes back `undefined` for a picture
 * that cannot be decoded or has more than 50 million pixels, so a broken or enormous file never becomes a cover.
 */
export async function shrinkCover(bytes: Buffer, mediaType: string, load: () => Promise<Engine> = loadEngine): Promise<Cover | undefined> {
  const original: Cover = { bytes, mediaType };
  if (!REDRAWN.has(mediaType)) return original;
  let sharp: Engine;
  try { sharp = await load(); } catch { return original; }
  try {
    const picture = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' });
    const { width = 0, height = 0, orientation = 1, pages = 1 } = await picture.metadata();
    if (pages > 1) return original;
    const turned = orientation >= 5;
    const scale = Math.min(1, Math.max(LARGEST_VIEW.width / (turned ? height : width), LARGEST_VIEW.height / (turned ? width : height)));
    const smaller = await picture.rotate().keepIccProfile().resize({ width: Math.round((turned ? height : width) * scale) })
      .webp({ quality: QUALITY, effort: EFFORT, smartSubsample: true, alphaQuality: 100 }).toBuffer();
    return smaller.length <= bytes.length * (1 - MIN_SAVING) && bytes.length - smaller.length >= MIN_SAVED_BYTES ? { bytes: smaller, mediaType: 'image/webp' } : original;
  } catch { return undefined; }
}
