import { boardFetch } from './host-access';
import { ASSET_TYPES, HTML_TYPE, MARKDOWN_TYPE, OBJECT_SIZE_LIMITS, type Board, type BoardObject, type NewAsset } from '../domain/board';

// Pictures chosen in this browser show at once; other viewers load the saved file from the host.
const previews = new Map<string, string>();
/** Where this browser reads an asset: its local copy while the host may not hold it yet, else the board's address. */
export const assetUrl = (assetId: string) => previews.get(assetId) ?? `/api/assets/${assetId}`;

export function rememberPreview(assetId: string, file: File): void {
  if (!previews.has(assetId)) previews.set(assetId, URL.createObjectURL(file));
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
  const response = await boardFetch('/api/assets', { method: 'POST', headers: { 'Content-Type': fileType(file), 'X-Frames-Asset-Name': encodeURIComponent(file.name) }, body: file, signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `${file.name} could not be uploaded. Try again.`);
  return body as NewAsset;
}
