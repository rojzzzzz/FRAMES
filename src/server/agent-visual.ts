/// <reference lib="dom" />
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { userInfo } from 'node:os';
import type { Browser, Page, Route } from 'playwright-core';
import { canvasGeometry, HTML_TYPE, type Board, type BoardObject, type StrokePoint } from '../domain/board.ts';
import { bounds, drawnGeometry, regionQuery, type Region } from '../domain/board-region.ts';
import { htmlPreview, dataAddress } from './html-preview.ts';
import type { ProjectStore } from './store.ts';
import { fileSink, HostLog } from './host-log.ts';

const client = new URL('../../dist/client/', import.meta.url);
// Compiled server files live in dist/server, source files in src/server.
const clientRoot = import.meta.url.endsWith('.ts') ? client : new URL('../client/', import.meta.url);
const origin = 'http://frames-render.invalid';
const maxSide = 1024;
const closingBrowsers = new Set<Promise<void>>();

/** Host shutdown drains teardown; delivering an already captured image never waits for Edge profile deletion. */
export async function waitForVisualCleanup() { await Promise.all(closingBrowsers); }

function closeBrowser(browser: Browser, project: string) {
  const closed = browser.close()
    .catch(error => { new HostLog(fileSink(project)).error('closing the visual renderer', error); })
    .finally(() => { closingBrowsers.delete(closed); });
  closingBrowsers.add(closed);
}

/** An upright card thumbnail. Fractions of its bounds map to the rotated board card. */
export async function viewObject(store: ProjectStore, board: Board, object: BoardObject) {
  const geometry = canvasGeometry(board, object.id);
  const scale = Math.min(1, maxSide / geometry.width, maxSide / geometry.height);
  const width = Math.max(1, Math.round(geometry.width * scale)), height = Math.max(1, Math.round(geometry.height * scale));
  const snapshot: Board = { ...board,
    objects: [{ ...object, parent: null, geometry: { ...geometry, x: 0, y: 0, rotation: 0 } }],
    connections: [], discussions: [], order: [object.id] };
  const assetId = String(object.content.assetId);
  if (!Object.hasOwn(board.assets, assetId)) throw Object.assign(new Error('The card file is missing.'), { code: 'ENOENT' });
  const asset = store.registeredAsset(assetId);
  if (!asset) throw Object.assign(new Error('The card file is missing.'), { code: 'ENOENT' });
  // Read the source before launching so a missing file is reported rather than captured as an error card.
  const bytes = await readFile(asset.file);
  const images = await cardImages(store, board, object);
  const data = await render(store, board, { board: object.type === 'image' ? { objects: snapshot.objects } : snapshot, images: new Map([[object.id, images]]),
    file: id => id === assetId ? bytes : undefined, path: object.type === 'image' ? '/image-preview.html' : '/',
    viewport: { width: maxSide, height: maxSide } }, async page => {
    const card = page.locator('.canvas-object');
    await card.waitFor();
    await card.evaluate((element, size) => {
      document.body.append(element);
      document.getElementById('root')!.style.visibility = 'hidden';
      document.body.style.background = 'var(--canvas)';
      Object.assign((element as HTMLElement).style, { position: 'fixed', left: '0', top: '0', width: size.width + 'px', height: size.height + 'px', transform: `scale(${size.scale})`, transformOrigin: 'top left', zIndex: '2147483647' });
      const frame = element.querySelector('iframe');
      if (frame) frame.loading = 'eager';
    }, { width: geometry.width, height: geometry.height, scale });
    if (object.type === 'document' && asset.mediaType !== HTML_TYPE) await card.locator('.document-body[aria-busy="false"]').waitFor();
    await card.evaluate(async element => {
      await Promise.all([...element.querySelectorAll('img')].map(image => image.decode()));
      await document.fonts.ready;
    });
    if (asset.mediaType === HTML_TYPE) {
      const frame = await card.locator('iframe').elementHandle();
      const content = await frame.contentFrame();
      // Reparenting an iframe reloads it. Wait for the preview, not its initial about:blank.
      await content?.waitForURL(new URL((await frame.getAttribute('src'))!, origin).href);
      await content?.waitForLoadState('load');
      await content?.evaluate(async () => {
        await Promise.all([...document.images].map(image => image.decode()));
        await document.fonts.ready;
      });
    }
    return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height }, animations: 'disabled' });
  });
  const angle = geometry.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const xAxis = { x: c * geometry.width, y: s * geometry.width }, yAxis = { x: -s * geometry.height, y: c * geometry.height };
  return { revision: board.revision, id: object.id, image: { mimeType: 'image/png', data: data.toString('base64'), width, height },
    mapping: { units: 'thumbnail fractions from 0 to 1, including any letterboxing', formula: 'board = origin + x * xAxis + y * yAxis',
      origin: { x: geometry.x + geometry.width / 2 - (xAxis.x + yAxis.x) / 2, y: geometry.y + geometry.height / 2 - (xAxis.y + yAxis.y) / 2 }, xAxis, yAxis },
    ...(object.type === 'image' ? { crop: object.content.crop ?? { x: 0, y: 0, width: 1, height: 1 } } : {}) };
}

/**
 * A board region as the canvas draws it, in the light theme so fills and strokes show the colours the board stores.
 * Fractions of the picture map to the board region. `loop`, the board points of a circled area, is drawn over it.
 */
export async function viewRegion(store: ProjectStore, board: Board, id: string, region: Region, loop?: StrokePoint[]) {
  const scale = Math.min(1, maxSide / region.width, maxSide / region.height);
  const width = Math.max(1, Math.round(region.width * scale)), height = Math.max(1, Math.round(region.height * scale));
  const shown = shownIn(board, region);
  const snapshot: Board = { ...board, discussions: [],
    objects: board.objects.filter(object => shown.objects.has(object.id)),
    connections: board.connections.filter(connection => shown.connections.has(connection.id)),
    order: board.order.filter(item => shown.objects.has(item)) };
  const images = new Map<string, Map<string, string>>();
  for (const object of snapshot.objects) if (object.type === 'document') images.set(object.id, await cardImages(store, board, object));
  const data = await render(store, board, { board: snapshot, images, file: () => undefined, path: '/' + regionQuery(region), viewport: { width, height } }, async page => {
    await page.locator('.react-flow__viewport').waitFor();
    // Wait until every object is measured and every connector between them is drawn.
    await page.waitForFunction(({ objects, connections }) =>
      document.querySelectorAll('.react-flow__node').length === objects && document.querySelectorAll('.react-flow__edge').length === connections
      && ![...document.querySelectorAll<HTMLElement>('.react-flow__node')].some(node => node.style.visibility === 'hidden'),
    { objects: snapshot.objects.length, connections: snapshot.connections.length });
    await page.locator('.document-body[aria-busy="true"]').first().waitFor({ state: 'detached' });
    await page.evaluate(async () => {
      await Promise.all([...document.querySelectorAll('img')].map(image => image.decode().catch(() => undefined)));
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    if (loop) await drawLoop(page, loop.map(([x, y]) => [(x - region.x) * width / region.width, (y - region.y) * height / region.height]));
    return page.screenshot({ type: 'png', animations: 'disabled' });
  });
  return { revision: board.revision, id, image: { mimeType: 'image/png', data: data.toString('base64'), width, height },
    mapping: { units: 'picture fractions from 0 to 1', formula: 'board = origin + x * xAxis + y * yAxis',
      origin: { x: region.x, y: region.y }, xAxis: { x: region.width, y: 0 }, yAxis: { x: 0, y: region.height } } };
}

/** Draws a circled area's loop over a captured page, in the colour it has on the board. */
async function drawLoop(page: Page, points: number[][]) {
  await page.evaluate(path => {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg'), line = document.createElementNS(namespace, 'path');
    Object.assign(svg.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '2147483647', overflow: 'visible' });
    line.setAttribute('d', path);
    Object.assign(line.style, { fill: 'none', stroke: 'var(--focus)', strokeWidth: '2', strokeDasharray: '7 6', strokeLinejoin: 'round' });
    svg.append(line); document.body.append(svg);
  }, 'M' + points.map(point => point.join(' ')).join('L') + 'Z');
}

/** The objects and connectors that can show in `region`, with every container and connector end they need. */
function shownIn(board: Board, region: Region) {
  const byId = new Map(board.objects.map(object => [object.id, object]));
  const box = (id: string) => { const object = byId.get(id)!; return bounds([{ geometry: drawnGeometry(object, canvasGeometry(board, id)) }]); };
  const meets = (a: Region) => a.x < region.x + region.width && region.x < a.x + a.width && a.y < region.y + region.height && region.y < a.y + a.height;
  const objects = new Set<string>(), connections = new Set<string>();
  const keep = (id: string) => { for (let item: string | null | undefined = id; item && byId.has(item) && !objects.has(item); item = byId.get(item)!.parent) objects.add(item); };
  for (const object of board.objects) if (meets(box(object.id))) keep(object.id);
  for (const connection of board.connections) {
    const { source, target } = connection.ends;
    if (!byId.has(source.objectId) || !byId.has(target.objectId)) continue;
    // A connector can cross the region between two objects outside it.
    const from = box(source.objectId), to = box(target.objectId), x = Math.min(from.x, to.x), y = Math.min(from.y, to.y);
    if (!meets({ x, y, width: Math.max(from.x + from.width, to.x + to.width) - x, height: Math.max(from.y + from.height, to.y + to.height) - y })) continue;
    keep(source.objectId); keep(target.objectId); connections.add(connection.id);
  }
  return { objects, connections };
}

/** The pictures a Markdown or HTML card shows, by the name its source uses. */
async function cardImages(store: ProjectStore, board: Board, object: BoardObject) {
  const images = new Map<string, string>();
  for (const [name, id] of Object.entries((object.content.images ?? {}) as Record<string, string>)) {
    if (!Object.hasOwn(board.assets, id)) continue;
    const image = store.registeredAsset(id);
    if (!image) throw Object.assign(new Error(`The card image file is missing: ${id}.`), { code: 'ENOENT' });
    if (/^image\/(?:png|jpeg|gif|webp)$/.test(image.mediaType)) images.set(name, dataAddress(image.mediaType, await readFile(image.file)));
  }
  return images;
}

type Scene = { board: unknown; images: Map<string, Map<string, string>>; file: (id: string) => Buffer | undefined; path: string; viewport: { width: number; height: number } };

/** Opens the built client on a frozen board in a headless Edge with no network and no board writes, and captures it. */
async function render(store: ProjectStore, board: Board, scene: Scene, capture: (page: Page) => Promise<Buffer>) {
  const { chromium } = await import('playwright-core');
  // Edge's Windows known-folder lookup fails with a fabricated USERPROFILE (test isolation).
  // Use the OS account's folder; Playwright still supplies a fresh --user-data-dir,
  // and HOME/APPDATA/LOCALAPPDATA stay isolated. Never fall back to a different browser.
  const env = { ...process.env, USERPROFILE: userInfo().homedir };
  const browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 10_000, env });
  try {
    const page = await browser.newPage({ viewport: scene.viewport, colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(10_000);
    const cards = new Map(board.objects.map(object => [String(object.content.assetId), object.id]));
    await page.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
      if (url.pathname === '/api/board') return route.fulfill({ json: scene.board });
      if (url.pathname === '/api/me') return route.fulfill({ json: { id: store.ownerId, host: true } });
      if (url.pathname === '/api/host') return route.fulfill({ json: {} });
      if (url.pathname === '/api/agent-settings') return route.fulfill({ json: { agents: [] } });
      if (url.pathname.startsWith('/api/assets/')) {
        const id = url.pathname.split('/').at(3);
        if (id === undefined || !Object.hasOwn(board.assets, id)) return route.abort();
        const file = store.registeredAsset(id);
        if (!file) return route.abort();
        const data = scene.file(id) ?? await readFile(file.file);
        const preview = url.pathname.endsWith('/preview');
        return route.fulfill({ body: preview ? htmlPreview(data, scene.images.get(cards.get(id) ?? '') ?? new Map()) : data,
          contentType: preview ? 'text/html' : file.mediaType });
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] });
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      // Serve only built client files; URLs cannot escape its directory.
      if (!/^[a-zA-Z0-9_./-]+$/.test(path) || path.split('/').includes('..')) return route.abort();
      const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };
      try { return await route.fulfill({ body: await readFile(new URL(path, clientRoot)), contentType: types[extname(path)] ?? 'application/octet-stream' }); }
      catch { return route.abort(); }
    });
    await page.goto(origin + scene.path);
    return await capture(page);
  } finally { closeBrowser(browser, store.project); }
}
