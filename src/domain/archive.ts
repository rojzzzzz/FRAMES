import { BoardError, MAX_ASSET_BYTES, type Board } from './board.ts';
import { isRecord } from './validation.ts';

/** The `.frames` archive container, documented in docs/archive-format.md. The board inside is the working document, unchanged. */
const ARCHIVE_FORMAT = 'frames-archive';
/**
 * Version 1 holds the board and its assets; version 2 adds the shared data of HTML cards.
 * An archive says 2 only when it holds some, so a FRAMES that knows 1 still imports every board it can import whole.
 */
const ARCHIVE_VERSIONS = [1, 2] as const;
type ArchiveVersion = typeof ARCHIVE_VERSIONS[number];
export const MANIFEST_FILE = 'manifest.json';
export const BOARD_FILE = 'board.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_BOARD_BYTES = 256 * 1024 * 1024;
export const MAX_ARCHIVE_FILES = 20_000;
const MAX_SHARED_STATE_BYTES = 256 * 1024;
const SHARED_STATE_FILE = /^shared-state\/[0-9a-f]{64}\.json$/;
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024;

/** `sharedState` names the shared-data files of version 2, so a file dropped from the package is noticed; version 1 has none. */
export interface ArchiveManifest { format: typeof ARCHIVE_FORMAT; version: ArchiveVersion; boardId: string; title: string; revision: number; exportedAt: string; sharedState?: string[] }

export const archiveManifest = (board: Board, sharedState: string[] = [], exportedAt = new Date().toISOString()): ArchiveManifest => ({
  format: ARCHIVE_FORMAT, version: sharedState.length ? 2 : 1, boardId: board.id, title: board.title, revision: board.revision, exportedAt, ...(sharedState.length ? { sharedState } : {}),
});

/** The files an archive of this board holds: the manifest, the board, every registered asset at its package-relative path, and the shared data its manifest names. */
export const archiveFiles = (board: Board, sharedState: string[] = []): string[] => [MANIFEST_FILE, BOARD_FILE, ...Object.values(board.assets).map(asset => asset.path), ...sharedState];

/** The most bytes a file of an archive may hold, or undefined for a name no archive holds. */
export function archiveFileLimit(name: string): number | undefined {
  if (name === MANIFEST_FILE) return MAX_MANIFEST_BYTES;
  if (name === BOARD_FILE) return MAX_BOARD_BYTES;
  if (SHARED_STATE_FILE.test(name)) return MAX_SHARED_STATE_BYTES;
  return /^assets\/[0-9a-f]{64}\.[a-z0-9]{1,8}$/.test(name) ? MAX_ASSET_BYTES : undefined;
}

/** The card a shared-data file belongs to, or undefined when the file is not the shared data FRAMES keeps: the fields it knows are checked, any other it carries is left alone. */
export function sharedStateCard(text: string): { objectId: string; incarnation: number } | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!isRecord(value)) return undefined;
  const { objectId, incarnation, revision, keys, owned } = value;
  const entries = (list: unknown) => Array.isArray(list) && list.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string');
  const count = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0;
  return typeof objectId === 'string' && objectId && count(incarnation) && count(revision) && entries(keys) && entries(owned) ? { objectId, incarnation } : undefined;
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
export function parseManifest(text: string): ArchiveManifest & { sharedState: string[] } {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new BoardError('This is not a FRAMES archive: its manifest.json is not valid.'); }
  if (!isRecord(value) || value['format'] !== ARCHIVE_FORMAT) throw new BoardError('This is not a FRAMES archive: its manifest.json does not say so.');
  const version = ARCHIVE_VERSIONS.find(known => known === value['version']);
  if (version === undefined) {
    const found = typeof value['version'] === 'number' ? ` ${String(value['version'])}` : '';
    throw new BoardError(`This archive uses format version${found}, which this FRAMES cannot import. Update FRAMES, then import it again. Nothing was imported.`);
  }
  const { boardId, title, revision, exportedAt } = value;
  if (typeof boardId !== 'string' || typeof title !== 'string' || typeof revision !== 'number' || typeof exportedAt !== 'string') throw new BoardError('This is not a FRAMES archive: its manifest.json is incomplete.');
  const listed = version === 1 ? [] : value['sharedState'];
  if (!Array.isArray(listed) || listed.some(name => typeof name !== 'string' || !SHARED_STATE_FILE.test(name)) || new Set(listed).size !== listed.length) throw new BoardError('This is not a FRAMES archive: its manifest.json is incomplete.');
  return { format: ARCHIVE_FORMAT, version, boardId, title, revision, exportedAt, sharedState: listed as string[] };
}
