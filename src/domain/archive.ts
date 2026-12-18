import { BoardError, MAX_ASSET_BYTES, type Board } from './board.ts';
import { isRecord } from './validation.ts';

/** The `.frames` archive container, documented in docs/archive-format.md. The board inside is the working document, unchanged. */
const ARCHIVE_FORMAT = 'frames-archive';
const ARCHIVE_VERSION = 1;
export const MANIFEST_FILE = 'manifest.json';
export const BOARD_FILE = 'board.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_BOARD_BYTES = 256 * 1024 * 1024;
export const MAX_ARCHIVE_FILES = 20_000;
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024;

export interface ArchiveManifest { format: typeof ARCHIVE_FORMAT; version: typeof ARCHIVE_VERSION; boardId: string; title: string; revision: number; exportedAt: string }

export const archiveManifest = (board: Board, exportedAt = new Date().toISOString()): ArchiveManifest =>
  ({ format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, boardId: board.id, title: board.title, revision: board.revision, exportedAt });

/** The files an archive of this board holds: the manifest, the board, and every registered asset at its package-relative path. */
export const archiveFiles = (board: Board): string[] => [MANIFEST_FILE, BOARD_FILE, ...Object.values(board.assets).map(asset => asset.path)];

/** The most bytes a file of an archive may hold, or undefined for a name no archive holds. */
export function archiveFileLimit(name: string): number | undefined {
  if (name === MANIFEST_FILE) return MAX_MANIFEST_BYTES;
  if (name === BOARD_FILE) return MAX_BOARD_BYTES;
  return /^assets\/[0-9a-f]{64}\.[a-z0-9]{1,8}$/.test(name) ? MAX_ASSET_BYTES : undefined;
}

/** Why an archive may not hold a file of this name, or undefined when it may. */
export function refuseArchiveFile(name: string): string | undefined {
  if (archiveFileLimit(name) !== undefined) return undefined;
  const unsafe = name.startsWith('/') || name.includes('\\') || name.split('/').some(part => part === '..' || part === '.') || /^[a-zA-Z]:/.test(name) || /[\0-\x1f]/.test(name);
  const shown = JSON.stringify(name.slice(0, 80));
  return unsafe ? `The archive holds a file with an unsafe name, ${shown}. Nothing was imported.`
    : `The archive holds ${shown}, which is not part of the format. Nothing was imported.`;
}

/** Reads the manifest of an archive, or says in plain words why this FRAMES cannot import it. */
export function parseManifest(text: string): ArchiveManifest {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new BoardError('This is not a FRAMES archive: its manifest.json is not valid.'); }
  if (!isRecord(value) || value['format'] !== ARCHIVE_FORMAT) throw new BoardError('This is not a FRAMES archive: its manifest.json does not say so.');
  if (value['version'] !== ARCHIVE_VERSION) {
    const found = typeof value['version'] === 'number' ? ` ${String(value['version'])}` : '';
    throw new BoardError(`This archive uses format version${found}, which this FRAMES cannot import. Update FRAMES, then import it again. Nothing was imported.`);
  }
  const { boardId, title, revision, exportedAt } = value;
  if (typeof boardId !== 'string' || typeof title !== 'string' || typeof revision !== 'number' || typeof exportedAt !== 'string') throw new BoardError('This is not a FRAMES archive: its manifest.json is incomplete.');
  return { format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, boardId, title, revision, exportedAt };
}
