import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  archiveFileLimit, archiveFiles, archiveManifest, BOARD_FILE, MANIFEST_FILE, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_FILES, parseManifest, refuseArchiveFile,
} from '../domain/archive.ts';
import { BoardError, parseBoard, serializeBoard, type Asset, type Board } from '../domain/board.ts';
import { writeFileAtomic } from './replace-file.ts';
import { bufferSource, fileSource, listZip, readZipEntry, writeZip, type ZipFile, type ZipSource } from './zip.ts';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const COMPRESSED_ALREADY = /^image\/(?:png|jpeg|gif|webp)$/;

/**
 * The `.frames` archive of a board: its manifest, the working document and every file the board registers, as one ZIP package.
 * It checks that the files are all on disk first, so a missing file is reported before anything is sent.
 * `fileOf` says where each registered file lives.
 */
export async function exportBoard(board: Board, fileOf: (asset: Asset) => string): Promise<AsyncGenerator<Buffer>> {
  if (Object.keys(board.assets).length > MAX_ARCHIVE_FILES) throw new BoardError(`Cannot export: the board registers more than ${MAX_ARCHIVE_FILES} files, more than an archive holds.`);
  const text = (name: string, content: string): ZipFile => ({ name, read: () => Promise.resolve(Buffer.from(content, 'utf8')) });
  const manifest = JSON.stringify(archiveManifest(board), null, 2) + '\n', document = serializeBoard(board);
  const files: ZipFile[] = [text(MANIFEST_FILE, manifest), text(BOARD_FILE, document)];
  const total = Object.values(board.assets).reduce((sum, asset) => sum + asset.size, Buffer.byteLength(manifest) + Buffer.byteLength(document));
  if (total > MAX_ARCHIVE_BYTES) throw new BoardError(`Cannot export: the board's files add up to ${(total / 2 ** 30).toFixed(1)} GB, more than the ${MAX_ARCHIVE_BYTES / 2 ** 30} GB an archive holds.`);
  for (const asset of Object.values(board.assets)) {
    const size = await stat(fileOf(asset)).then(found => found.size, () => undefined);
    if (size !== asset.size) throw new BoardError(`Cannot export: the file ${asset.name} (${asset.path}) is ${size === undefined ? 'missing' : 'not the file the board saved'}. Restore it, then export again.`);
  }
  for (const asset of Object.values(board.assets)) {
    files.push({ name: asset.path, store: COMPRESSED_ALREADY.test(asset.mediaType), read: async () => {
      const bytes = await readFile(fileOf(asset));
      if (sha256(bytes) !== asset.id) throw new BoardError(`Cannot export: the file ${asset.name} (${asset.path}) changed on disk. Restore it, then export again.`);
      return bytes;
    } });
  }
  return writeZip(files);
}

async function savedBoard(project: string): Promise<Board> {
  const file = join(project, '.frames', 'board.json');
  const text = await readFile(file, 'utf8').catch(() => { throw new BoardError(`There is no FRAMES board in ${project}. Run frames export in a project folder that has one.`); });
  try { return parseBoard(text); } catch (error) { throw new BoardError(`Cannot export ${file}: ${(error as Error).message}`); }
}

/** The archive of the board saved in `project`, read from its files: no running host is needed, and a running one is not disturbed. */
export async function exportProject(project: string): Promise<AsyncGenerator<Buffer>> {
  return exportBoard(await savedBoard(project), asset => join(project, '.frames', asset.path));
}

/** Writes the archive of the board saved in `project` to `out` (by default `<title>.frames` here) and returns where. Never replaces a file. */
export async function saveArchive(project: string, out?: string): Promise<string> {
  const board = await savedBoard(project), archive = await exportBoard(board, asset => join(project, '.frames', asset.path));
  const target = resolve(out ?? archiveName(board.title));
  const file = await open(target, 'wx').catch((error: NodeJS.ErrnoException) => {
    throw new BoardError(error.code === 'EEXIST' ? `${target} already exists. Choose another name with --out.` : `Cannot write ${target}: ${error.message}`);
  });
  try {
    for await (const chunk of archive) await file.write(chunk);
    await file.sync();
  } catch (error) {
    await file.close(); await unlink(target).catch(() => { /* Best effort: the export's own error follows. */ });
    throw error;
  }
  await file.close();
  return target;
}

/** The file name an archive of a board is saved under: its title, safe on every system. */
export const archiveName = (title: string) => (title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim() || 'board') + '.frames';

export interface Imported { title: string; objects: number; files: number }

/**
 * Creates the board an archive holds in `project`, which must not hold a board yet.
 * Everything is checked before the first byte is written, so a refused archive leaves the folder as it was.
 * The archive is a Buffer, or the path of a file read piece by piece.
 */
export async function importArchive(archive: Buffer | string, project: string): Promise<Imported> {
  return typeof archive === 'string' ? fileSource(archive, source => importFrom(source, project)) : importFrom(bufferSource(archive), project);
}

async function importFrom(source: ZipSource, project: string): Promise<Imported> {
  const folder = join(project, '.frames'), boardFile = join(folder, BOARD_FILE);
  if (await stat(boardFile).then(() => true, () => false)) throw new BoardError(`${project} already holds a FRAMES board. Import into a project folder that has none. Nothing was imported.`);
  const listed = await listZip(source, { maxEntries: MAX_ARCHIVE_FILES + 2, maxBytes: archiveFileLimit, maxTotal: MAX_ARCHIVE_BYTES, refuse: refuseArchiveFile });
  const entries = new Map(listed.map(entry => [entry.name, entry]));
  const entry = (name: string) => {
    const found = entries.get(name);
    if (!found) throw new BoardError(`The archive is incomplete: ${name} is missing. Nothing was imported.`);
    return found;
  };
  const manifest = parseManifest((await readZipEntry(source, entry(MANIFEST_FILE))).toString('utf8'));
  let board: Board;
  try { board = parseBoard((await readZipEntry(source, entry(BOARD_FILE))).toString('utf8')); }
  catch (error) { throw new BoardError(`The archive's ${BOARD_FILE} cannot be opened: ${(error as Error).message} Nothing was imported.`); }
  if (manifest.boardId !== board.id || manifest.revision !== board.revision) throw new BoardError('The archive is inconsistent: its manifest describes a different board than board.json. Nothing was imported.');
  const expected = new Set(archiveFiles(board));
  for (const name of expected) entry(name);
  for (const name of entries.keys()) if (!expected.has(name)) throw new BoardError(`The archive holds ${JSON.stringify(name)}, which no board object uses. Nothing was imported.`);
  const assets = Object.values(board.assets);
  for (const asset of assets) {
    const bytes = await readZipEntry(source, entry(asset.path));
    if (bytes.length !== asset.size || sha256(bytes) !== asset.id) throw new BoardError(`The archive is damaged: ${asset.path} is not the file ${asset.name} the board saved. Nothing was imported.`);
    const there = await readFile(join(folder, asset.path)).catch(() => undefined);
    if (there && sha256(there) !== asset.id) throw new BoardError(`${join(folder, asset.path)} already exists and holds a different file. Nothing was imported.`);
  }
  await mkdir(join(folder, 'assets'), { recursive: true });
  for (const asset of assets) await writeFileAtomic(join(folder, asset.path), await readZipEntry(source, entry(asset.path)));
  // The board comes last: until it is there, a failed import leaves no board for FRAMES to open.
  await writeFileAtomic(boardFile, serializeBoard(board));
  return { title: board.title, objects: board.objects.length, files: assets.length };
}
