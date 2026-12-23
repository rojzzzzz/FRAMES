import { expect, it } from 'vitest';
import sharp from 'sharp';
import { clearlySmaller, shrinkCover } from '../src/server/cover-image';

/** A photo-like picture: smooth colour with fine grain, so a JPEG of it is large enough to shrink. */
async function photo(width: number, height: number, quality = 90) {
  const grain = Buffer.alloc(width * height * 3);
  let seed = 7;
  for (let i = 0; i < grain.length; i++) { seed = Math.imul(seed, 1664525) + 1013904223 | 0; grain[i] = 100 + (i / 3 % width) / width * 80 + ((seed >>> 24) - 128) * 0.15; }
  return sharp(grain, { raw: { width, height, channels: 3 } }).jpeg({ quality }).toBuffer();
}

/** Whether the cover comes back as the very bytes and type it went in as (a failure here prints no megabytes of bytes). */
async function untouched(bytes: Buffer, mediaType: string) {
  const cover = await shrinkCover(bytes, mediaType);
  return cover !== undefined && cover.mediaType === mediaType && cover.bytes.equals(bytes);
}

it('saves a cover sharper than any card shows it as a WebP just big enough to fill the largest view, keeping its proportions', async () => {
  const original = await photo(2400, 1260);
  const cover = await shrinkCover(original, 'image/jpeg');
  expect(cover?.mediaType).toBe('image/webp');
  expect(cover!.bytes.length).toBeLessThan(original.length);
  const { width, height, format } = await sharp(cover!.bytes).metadata();
  expect({ width, height, format }).toEqual({ width: 1800, height: 945, format: 'webp' });
});

it('never enlarges a small cover, and still saves it smaller', async () => {
  const grain = Buffer.from(Buffer.alloc(600 * 315 * 3).map((_, i) => 100 + (i / 3 % 600) / 8 + (Math.imul(i, 2654435761) >>> 29)));
  const original = await sharp(grain, { raw: { width: 600, height: 315, channels: 3 } }).png().toBuffer();
  const cover = await shrinkCover(original, 'image/png');
  expect(cover?.mediaType).toBe('image/webp');
  expect(cover!.bytes.length).toBeLessThan(original.length);
  const { width, height } = await sharp(cover!.bytes).metadata();
  expect({ width, height }).toEqual({ width: 600, height: 315 });
});

it.each([
  ['saves 10% and 10 KB', 90_000, 100_000, true],
  ['saves 9% of a big file', 91_000, 100_000, false],
  ['saves 1 KB of a small file', 3_976, 5_000, true],
  ['saves 1,023 bytes of a small file', 3_977, 5_000, false],
  ['is not smaller at all', 5_000, 5_000, false],
  ['is bigger', 5_001, 5_000, false],
])('treats a version that %s as clearly smaller: %s', (_, smaller, original, expected) => {
  expect(clearlySmaller(smaller, original)).toBe(expected);
});

it('keeps the original when the smaller version is not clearly smaller', async () => {
  const lean = await sharp(await photo(1200, 630)).webp({ quality: 40 }).toBuffer();
  const tiny = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#5b3df5' } }).png().toBuffer();
  expect(await untouched(lean, 'image/webp')).toBe(true);
  expect(await untouched(tiny, 'image/png')).toBe(true);
});

it('keeps the see-through parts of a PNG cover see-through', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1260"><circle cx="1200" cy="630" r="570" fill="#5b3df5"/></svg>';
  const original = await sharp(Buffer.from(svg)).png().toBuffer();
  const cover = await shrinkCover(original, 'image/png');
  expect(cover?.mediaType).toBe('image/webp');
  const { data, info } = await sharp(cover!.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info.width).toBe(1800);
  expect(data[3]).toBe(0);
  const middle = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
  expect(data[middle + 3]).toBe(255);
});

it.each(['gif', 'webp'] as const)('keeps an animated %s cover exactly as the site sent it, so it still moves', async format => {
  const frame = (background: string) => sharp({ create: { width: 800, height: 420, channels: 3, background } }).png().toBuffer();
  const frames = await Promise.all(['#ff0000', '#00ff00', '#0000ff'].map(frame));
  const original = await sharp(frames, { join: { animated: true } }).toFormat(format, { loop: 0, delay: [100, 100, 100] }).toBuffer();
  expect((await sharp(original, { animated: true }).metadata()).pages).toBe(3);
  expect(await untouched(original, `image/${format}`)).toBe(true);
});

it('keeps an SVG cover as it is', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1260"><rect width="2400" height="1260" fill="#5b3df5"/></svg>');
  expect(await untouched(svg, 'image/svg+xml')).toBe(true);
});

it('turns a photo the way its camera said, as a browser would show the original', async () => {
  const sideways = await sharp(await photo(2400, 1260)).withMetadata({ orientation: 6 }).jpeg({ quality: 90 }).toBuffer();
  const cover = await shrinkCover(sideways, 'image/jpeg');
  const { width, height, orientation } = await sharp(cover!.bytes).metadata();
  expect({ width, height, orientation }).toEqual({ width: 1200, height: 2286, orientation: undefined });
});

it('refuses a file that only claims to be a picture', async () => {
  expect(await shrinkCover(Buffer.from('<html>not an image</html>'), 'image/jpeg')).toBeUndefined();
  const cut = (await photo(1200, 630)).subarray(0, 4000);
  expect(await shrinkCover(cut, 'image/jpeg')).toBeUndefined();
});

it('refuses a picture of more than 50 million pixels, however small its file', async () => {
  const flat = await sharp({ create: { width: 8000, height: 6500, channels: 3, background: '#5b3df5' } }).png({ compressionLevel: 9 }).toBuffer();
  expect(flat.length).toBeLessThan(5 * 1024 * 1024);
  expect(await shrinkCover(flat, 'image/png')).toBeUndefined();
});

it('saves the cover as sent where the image library cannot load', async () => {
  const original = await photo(2400, 1260);
  const cover = await shrinkCover(original, 'image/jpeg', () => Promise.reject(new Error('The native part is missing.')));
  expect(cover !== undefined && cover.mediaType === 'image/jpeg' && cover.bytes.equals(original)).toBe(true);
});

it('keeps the colour profile of a photo, so a browser shows its colours as it showed the original', async () => {
  const grain = Buffer.from(Buffer.alloc(2400 * 1260 * 3).map((_, i) => 120 + (Math.imul(i, 2654435761) >>> 27)));
  const raw = { raw: { width: 2400, height: 1260, channels: 3 } } as const;
  const tagged = await shrinkCover(await sharp(grain, raw).withIccProfile('p3').jpeg({ quality: 90 }).toBuffer(), 'image/jpeg');
  const untagged = await shrinkCover(await sharp(grain, raw).jpeg({ quality: 90 }).toBuffer(), 'image/jpeg');
  expect(tagged?.mediaType).toBe('image/webp');
  expect((await sharp(tagged!.bytes).metadata()).icc).toBeDefined();
  expect((await sharp(untagged!.bytes).metadata()).icc).toBeUndefined();
});

it('keeps an animated PNG as sent, so it still moves', async () => {
  const still = await sharp({ create: { width: 800, height: 420, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 30 } } }).png().toBuffer();
  const header = still.subarray(0, 33), animation = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]), Buffer.from([0, 0, 0, 0])]);
  const apng = Buffer.concat([header, animation, still.subarray(33)]);
  expect(await untouched(apng, 'image/png')).toBe(true);
});

it('shrinks a very wide cover enough for WebP, which cannot hold a side over 16,383 pixels', async () => {
  const wide = await sharp({ create: { width: 17000, height: 400, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 20 } } }).jpeg({ quality: 80 }).toBuffer();
  const cover = await shrinkCover(wide, 'image/jpeg');
  expect(cover?.mediaType).toBe('image/webp');
  expect((await sharp(cover!.bytes).metadata()).width).toBe(4096);
});
