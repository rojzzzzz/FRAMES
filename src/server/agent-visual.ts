/// <reference lib="dom" />
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { userInfo } from 'node:os';
import type { Browser, Route } from 'playwright-core';
import { canvasGeometry, HTML_TYPE, type Board, type BoardObject } from '../domain/board.ts';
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
    connections: [], discussions: [], agentChanges: [], order: [object.id] };
  const assetId = String(object.content.assetId);
  if (!Object.hasOwn(board.assets, assetId)) throw Object.assign(new Error('The card file is missing.'), { code: 'ENOENT' });
  const asset = store.registeredAsset(assetId);
  if (!asset) throw Object.assign(new Error('The card file is missing.'), { code: 'ENOENT' });
  // Read the source before launching so a missing file is reported rather than captured as an error card.
  const bytes = await readFile(asset.file);
  const images = new Map<string, string>();
  for (const [name, id] of Object.entries((object.content.images ?? {}) as Record<string, string>)) {
    if (!Object.hasOwn(board.assets, id)) continue;
    const image = store.registeredAsset(id);
    if (!image) throw Object.assign(new Error(`The card image file is missing: ${id}.`), { code: 'ENOENT' });
    if (/^image\/(?:png|jpeg|gif|webp)$/.test(image.mediaType)) images.set(name, dataAddress(image.mediaType, await readFile(image.file)));
  }
  const { chromium } = await import('playwright-core');
  // Edge's Windows known-folder lookup fails with a fabricated USERPROFILE (test isolation).
  // Use the OS account's folder; Playwright still supplies a fresh --user-data-dir,
  // and HOME/APPDATA/LOCALAPPDATA stay isolated. Never fall back to a different browser.
  const env = { ...process.env, USERPROFILE: userInfo().homedir };
  const browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 10_000, env });
  try {
    const page = await browser.newPage({ viewport: { width: maxSide, height: maxSide }, colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(10_000);
    // This browser sees a frozen board and registered assets only. No network or board writes.
    await page.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
      if (url.pathname === '/api/board') return route.fulfill({ json: object.type === 'image' ? { objects: snapshot.objects } : snapshot });
      if (url.pathname === '/api/me') return route.fulfill({ json: { id: store.ownerId, host: true } });
      if (url.pathname === '/api/host') return route.fulfill({ json: {} });
      if (url.pathname === '/api/agent-settings') return route.fulfill({ json: { agents: [] } });
      if (url.pathname.startsWith('/api/assets/')) {
        const id = url.pathname.split('/').at(3);
        if (id === undefined || !Object.hasOwn(board.assets, id)) return route.abort();
        const file = store.registeredAsset(id);
        if (!file) return route.abort();
        const data = id === assetId ? bytes : await readFile(file.file);
        return route.fulfill({ body: url.pathname.endsWith('/preview') ? htmlPreview(data, images) : data,
          contentType: url.pathname.endsWith('/preview') ? 'text/html' : file.mediaType });
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] });
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      // Serve only built client files; URLs cannot escape its directory.
      if (!/^[a-zA-Z0-9_./-]+$/.test(path) || path.split('/').includes('..')) return route.abort();
      const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };
      try { return await route.fulfill({ body: await readFile(new URL(path, clientRoot)), contentType: types[extname(path)] ?? 'application/octet-stream' }); }
      catch { return route.abort(); }
    });
    await page.goto(origin + (object.type === 'image' ? '/image-preview.html' : '/'));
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
    const data = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height }, animations: 'disabled' });
    const angle = geometry.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const xAxis = { x: c * geometry.width, y: s * geometry.width }, yAxis = { x: -s * geometry.height, y: c * geometry.height };
    return { revision: board.revision, id: object.id, image: { mimeType: 'image/png', data: data.toString('base64'), width, height },
      mapping: { units: 'thumbnail fractions from 0 to 1, including any letterboxing', formula: 'board = origin + x * xAxis + y * yAxis',
        origin: { x: geometry.x + geometry.width / 2 - (xAxis.x + yAxis.x) / 2, y: geometry.y + geometry.height / 2 - (xAxis.y + yAxis.y) / 2 }, xAxis, yAxis },
      ...(object.type === 'image' ? { crop: object.content.crop ?? { x: 0, y: 0, width: 1, height: 1 } } : {}) };
  } finally { closeBrowser(browser, store.project); }
}
