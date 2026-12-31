import { useSyncExternalStore } from 'react';
import { ASSET_TYPES, HTML_TYPE, MARKDOWN_TYPE, OBJECT_SIZE_LIMITS, type Board, type BoardObject, type NewAsset } from '../domain/board';

/** What this browser holds of the board's files, by asset. A card reads it with `use`, so it redraws when that changes. */
export class LocalFiles {
  private readonly held = new Map<string, string>();
  private readonly readers = new Set<() => void>();
  private readonly subscribe = (reader: () => void) => { this.readers.add(reader); return () => { this.readers.delete(reader); }; };
  get(assetId: string): string | undefined { return this.held.get(assetId); }
  set(assetId: string, value: string): void { this.held.set(assetId, value); for (const reader of this.readers) reader(); }
  use<T extends string | undefined>(read: () => T): T { return useSyncExternalStore(this.subscribe, read); }
}

// Pictures chosen in this browser show at once; other viewers load the saved file from the host.
const previews = new LocalFiles();
/** Where this browser reads an asset: its local copy while the host may not hold it yet, else the board's address. */
export const assetUrl = (assetId: string) => previews.get(assetId) ?? `/api/assets/${assetId}`;

/** The addresses of these assets, kept current in the component that shows them. */
export const useAssetUrls = (assetIds: readonly string[]) => previews.use(() => assetIds.map(assetUrl).join(' '));

export function rememberPreview(assetId: string, file: File): void {
  if (previews.get(assetId) === undefined) previews.set(assetId, URL.createObjectURL(file));
}

export const objectMediaType = (board: Board, object: BoardObject) => board.assets[String(object.content.assetId)]?.mediaType;

export async function imageSize(url: string) {
  const image = new Image(); image.src = url;
  try { await image.decode(); } catch { /* Unknown size: use the default box. */ }
  const width = image.naturalWidth || 480, height = image.naturalHeight || 360, { width: w, height: h } = OBJECT_SIZE_LIMITS;
  const scale = Math.min(1, 480 / width, 360 / height), grow = Math.max(1, w.min / (width * scale), h.min / (height * scale));
  return { width: Math.min(w.max, width * scale * grow), height: Math.min(h.max, height * scale * grow) };
}
const extensionTypes: Record<string, string> = Object.fromEntries(Object.entries(ASSET_TYPES).map(([type, ext]) => [ext, type]).concat([['jpeg', 'image/jpeg'], ['markdown', MARKDOWN_TYPE], ['htm', HTML_TYPE]]));
/** The board file type of `file`, from its name when the browser does not know it (as for Markdown). */
export const fileType = (file: File) => Object.hasOwn(ASSET_TYPES, file.type) ? file.type : extensionTypes[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? file.type;
export const isBoardFile = (file: File) => Object.hasOwn(ASSET_TYPES, fileType(file));
export async function uploadAsset(file: File): Promise<NewAsset> {
  const response = await fetch('/api/assets', { method: 'POST', headers: { 'Content-Type': fileType(file), 'X-Frames-Asset-Name': encodeURIComponent(file.name) }, body: file, signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `${file.name} could not be uploaded. Try again.`);
  return body as NewAsset;
}
