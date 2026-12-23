// Usage: node docs/measurements/lk-12-compare.mjs [output directory, by default in %TEMP%]   (after npm run build)
// Draws the original cover beside what FRAMES now saves and two smaller candidates, as a link card's picture shows them at the board's largest zoom (2.5)
// on a 2x and a 1x screen. Each cell is the middle of the card's 240 x 189 picture at that zoom; the screenshots are 1:1 with the screen's pixels.
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { shrinkCover } from '../../dist/server/cover-image.js';

const out = resolve(process.argv[2] ?? join(tmpdir(), 'lk-12-compare'));
await mkdir(out, { recursive: true });
const seeded = start => { let seed = start; return () => { seed = Math.imul(seed, 1664525) + 1013904223 | 0; return (seed >>> 8) / 16777216; }; };

/** Smooth colour at several scales plus grain, the sharpest kind of picture a site serves; fine text over it shows any softening. */
async function detail(width, height) {
  const random = seeded(11), grain = new Float32Array(width * height * 3), scale = 1;
  for (const [sigma, amplitude] of [[80, 90], [24, 50], [8, 34], [2.4, 22], [1, 16], [0.4, 10]]) {
    const raw = Buffer.alloc(width * height * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = Math.round(random() * 255);
    const blurred = await sharp(raw, { raw: { width, height, channels: 3 } }).blur(Math.max(0.3, sigma * scale)).normalise().raw().toBuffer();
    for (let i = 0; i < blurred.length; i++) grain[i] += (blurred[i] - 128) / 128 * amplitude;
  }
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = Math.max(0, Math.min(255, Math.round(128 + grain[i])));
  const marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${200 * scale}" y="${260 * scale}" width="${1000 * scale}" height="${130 * scale}" fill="#fff" opacity=".9"/><text x="${220 * scale}" y="${360 * scale}" font-family="Arial" font-weight="700" font-size="${96 * scale}" fill="#222">Fine print stays sharp</text><circle cx="${1800 * scale}" cy="${400 * scale}" r="${190 * scale}" fill="#ffd166" opacity=".85"/></svg>`;
  return sharp(pixels, { raw: { width, height, channels: 3 } }).composite([{ input: Buffer.from(marks) }]).jpeg({ quality: 85 }).toBuffer();
}
/** A graphic with a see-through margin, shown over the card's lilac picture background. */
const graphic = () => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect x="60" y="40" width="1080" height="550" rx="40" fill="#5b3df5"/><circle cx="900" cy="315" r="200" fill="#ffd166"/><text x="120" y="330" font-family="Arial" font-weight="700" font-size="96" fill="#fff">Quarterly plan</text><text x="120" y="420" font-family="Arial" font-size="44" fill="#e6e0ff">What we ship, and when</text></svg>')).png().toBuffer();

const sharpest = await detail(2400, 1260);
const fixtures = { 'detail-2400x1260': ['image/jpeg', sharpest], 'detail-1200x630': ['image/jpeg', await sharp(sharpest).resize(1200, 630).jpeg({ quality: 85 }).toBuffer()], 'graphic-transparent-1200x630': ['image/png', await graphic()] };
const webp = (bytes, width) => sharp(bytes).resize({ width, withoutEnlargement: true }).webp({ quality: 80, effort: 2, smartSubsample: true, alphaQuality: 100 }).toBuffer();
const dataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;

const browser = await chromium.launch({ channel: 'msedge' });
const table = [];
try {
  for (const [name, [type, original]] of Object.entries(fixtures)) {
    const saved = await shrinkCover(original, type);
    const variants = [['Original', type, original], ['Saved now', saved.mediaType, saved.bytes], ['WebP 1200 px', 'image/webp', await webp(original, 1200)], ['WebP 960 px', 'image/webp', await webp(original, 960)]];
    table.push({ cover: name, ...Object.fromEntries(variants.map(([label, , bytes]) => [label, bytes.length])) });
    for (const [scene, zoom, density] of [['dpr2-zoom2.5', 2.5, 2], ['dpr1-zoom2.5', 2.5, 1]]) {
      const box = { width: Math.round(240 * zoom), height: Math.round(189 * zoom) };
      // A graphic is shown whole, to see its margin; a detailed cover only in the middle, to see its pixels.
      const cell = name.startsWith('graphic') ? box : { width: 300, height: 236 };
      const page = await browser.newPage({ viewport: { width: cell.width * 2 + 30, height: cell.height * 2 + 100 }, deviceScaleFactor: density });
      const cells = variants.map(([label, mediaType, bytes]) => `<div><div class="art"><img src="${dataUrl(mediaType, bytes)}"></div><p>${label}: ${(bytes.length / 1024).toFixed(0)} KB</p></div>`).join('');
      await page.setContent(`<style>body{margin:10px;font:13px Arial;background:#fff}.g{display:grid;grid-template-columns:${cell.width}px ${cell.width}px;gap:10px}.art{width:${cell.width}px;height:${cell.height}px;overflow:hidden;position:relative;background:#ebe4ff}img{position:absolute;width:${box.width}px;height:${box.height}px;object-fit:cover;left:${(cell.width - box.width) / 2}px;top:${(cell.height - box.height) / 2}px}p{margin:2px 0 8px}</style><div class="g">${cells}</div>`);
      await page.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth));
      await writeFile(join(out, `${name}-${scene}.png`), await page.screenshot());
      await page.close();
    }
  }
} finally { await browser.close(); }
console.table(table);
