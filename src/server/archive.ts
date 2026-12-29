import { mkdir, open, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import {
  archiveFileLimit, archiveFiles, archiveManifest, BOARD_FILE, MANIFEST_FILE, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_FILES, parseManifest, refuseArchiveFile,
} from '../domain/archive.ts';
import { parseSharedSnapshot } from '../domain/shared-state.ts';
import { BoardError, parseBoard, serializeBoard, type Asset, type Board } from '../domain/board.ts';
import { ignoreInFrames } from './agent-secret.ts';
import { debateRecordName, readDebateRecord, validArchivedDebate } from './debate-record.ts';
import { acquireHostLock } from './host-lock.ts';
import { writeFileAtomic } from './replace-file.ts';
import { sharedStateName } from './shared-state.ts';
import { bufferSource, fileSource, listZip, readZipEntry, writeZip, type ZipFile, type ZipSource } from './zip.ts';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const COMPRESSED_ALREADY = /^image\/(?:png|jpeg|gif|webp)$/;
type RecordFile = { name: string; bytes: Buffer };
type DebateFile = RecordFile & { record: Record<string, unknown> };
type BoardVersion = Pick<Board, 'id' | 'revision'>;

/**
 * The `.frames` archive of a board: its manifest, the working document and every file the board registers, as one ZIP package.
 * It checks that the files are all on disk first, so a missing file is reported before anything is sent.
 * `fileOf` locates each registered asset. The saved card data and debates come from the project's .frames folder.
 */
export async function exportBoard(
  board: Board, fileOf: (asset: Asset) => string, project: string, readVersion: () => BoardVersion | Promise<BoardVersion> = () => board,
): Promise<AsyncGenerator<Buffer>> {
  if (Object.keys(board.assets).length > MAX_ARCHIVE_FILES) throw new BoardError(`Cannot export: the board registers more than ${MAX_ARCHIVE_FILES} files, more than an archive holds.`);
  const folder = join(project, '.frames');
  const shared = await sharedStateOf(board, join(folder, 'shared-state'));
  if (Object.keys(board.assets).length + shared.length > MAX_ARCHIVE_FILES) throw new BoardError(`Cannot export: the board's files and the shared data of its cards add up to more than ${MAX_ARCHIVE_FILES}, more than an archive holds.`);
  const debates: DebateFile[] = [];
  for await (const file of debateRecordsIn(folder, board.id)) if (file.record['status'] !== 'running') debates.push(file);
  if (debates.length) {
    const latest = await readVersion();
    if (latest.id !== board.id || latest.revision !== board.revision) {
      throw new BoardError('The board changed during export. Export it again to keep the debate votes with their voters.', 409);
    }
    for (const { name, record } of debates) {
      if (!validArchivedDebate(record, board, basename(name))) throw new BoardError(`Cannot export: the debate record ${name} is damaged or names a participant missing from the board.`);
    }
  }
  const records = [...shared, ...debates];
  if (Object.keys(board.assets).length + records.length > MAX_ARCHIVE_FILES) throw new BoardError(`Cannot export: the assets, shared card data and debate records add up to more than ${MAX_ARCHIVE_FILES} files, more than an archive holds.`);
  const text = (name: string, content: string | Buffer): ZipFile => ({ name, read: () => Promise.resolve(Buffer.from(content)) });
  const manifest = JSON.stringify(archiveManifest(board, { sharedState: shared.map(file => file.name), debates: debates.map(file => file.name) }), null, 2) + '\n';
  if (Buffer.byteLength(manifest) > archiveFileLimit(MANIFEST_FILE)!) throw new BoardError('Cannot export: the list of shared card data and debate records is too long for an archive.');
  const document = serializeBoard(board);
  const files: ZipFile[] = [text(MANIFEST_FILE, manifest), text(BOARD_FILE, document), ...records.map(file => text(file.name, file.bytes))];
  const total = Object.values(board.assets).reduce((sum, asset) => sum + asset.size,
    Buffer.byteLength(manifest) + Buffer.byteLength(document) + records.reduce((sum, file) => sum + file.bytes.length, 0));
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

/** The shared-data file of each card on the board that has one, as saved: they are small, and read now so the manifest can name them. */
async function sharedStateOf(board: Board, folder: string): Promise<RecordFile[]> {
  const found: RecordFile[] = [];
  for (const { id, incarnation } of board.objects) {
    const file = `${sharedStateName(board.id, { objectId: id, incarnation })}.json`, name = `shared-state/${file}`;
    const bytes = await readFile(join(folder, file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!bytes) continue;
    if (archiveFileLimit(name)! < bytes.length || parseSharedSnapshot(bytes.toString('utf8'))?.objectId !== id) {
      throw new BoardError(`Cannot export: the shared data of the card ${id} (${name}) is damaged or too large. Restore or delete it, then export again.`);
    }
    found.push({ name, bytes });
  }
  return found;
}

/** Find only saved records with names that bind them to this board. */
async function* debateRecordsIn(folder: string, boardId: string): AsyncGenerator<DebateFile> {
  const directory = join(folder, 'debates');
  const files = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const file of files) {
    const name = `debates/${file.name}`, limit = archiveFileLimit(name);
    if (!file.isFile() || limit === undefined) continue;
    const handle = await open(join(directory, file.name), 'r');
    let bytes: Buffer;
    try {
      const { size } = await handle.stat();
      if (size > limit) throw new BoardError(`The debate record ${name} is too large for an archive.`);
      // The host replaces the file atomically. Bound this read even if another tool edits it in place.
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(size + 1));
      if (bytesRead !== size) throw new BoardError(`The debate record ${name} changed while it was read. Try again.`);
      bytes = buffer.subarray(0, bytesRead);
    } finally { await handle.close(); }
    const record = readDebateRecord(bytes.toString('utf8'));
    if (typeof record?.['id'] === 'string' && file.name === debateRecordName(boardId, record['id'])) yield { name, bytes, record };
  }
}

async function savedBoard(project: string): Promise<Board> {
  const file = join(project, '.frames', 'board.json');
  const text = await readFile(file, 'utf8').catch(() => { throw new BoardError(`There is no FRAMES board in ${project}. Run frames export in a project folder that has one.`); });
  try { return parseBoard(text); } catch (error) { throw new BoardError(`Cannot export ${file}: ${(error as Error).message}`); }
}

/** The archive of the board saved in `project`, read from its files: no running host is needed, and a running one is not disturbed. */
export async function exportProject(project: string): Promise<AsyncGenerator<Buffer>> {
  return exportSavedBoard(project, await savedBoard(project));
}

const exportSavedBoard = (project: string, board: Board) =>
  exportBoard(board, asset => join(project, '.frames', asset.path), project, () => savedBoard(project));

/** Writes the archive of the board saved in `project` to `out` (by default `<title>.frames` here) and returns where. Never replaces a file. */
export async function saveArchive(project: string, out?: string): Promise<string> {
  const board = await savedBoard(project), archive = await exportSavedBoard(project, board);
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
  const refuseBoard = async () => {
    if (await stat(boardFile).then(() => true, () => false)) throw new BoardError(`${project} already holds a FRAMES board. Import into a project folder that has none. Nothing was imported.`);
  };
  await refuseBoard();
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
  const expected = new Set(archiveFiles(board, manifest));
  for (const name of expected) entry(name);
  for (const name of entries.keys()) if (!expected.has(name)) throw new BoardError(`The archive holds ${JSON.stringify(name)}, which no board object uses. Nothing was imported.`);
  const assets = Object.values(board.assets);
  for (const asset of assets) {
    const bytes = await readZipEntry(source, entry(asset.path));
    if (bytes.length !== asset.size || sha256(bytes) !== asset.id) throw new BoardError(`The archive is damaged: ${asset.path} is not the file ${asset.name} the board saved. Nothing was imported.`);
    const there = await readFile(join(folder, asset.path)).catch(() => undefined);
    if (there && sha256(there) !== asset.id) throw new BoardError(`${join(folder, asset.path)} already exists and holds a different file. Nothing was imported.`);
  }
  for (const name of manifest.sharedState) {
    const bytes = await readZipEntry(source, entry(name));
    const card = parseSharedSnapshot(bytes.toString('utf8'));
    if (!card) throw new BoardError(`The archive's ${name} is not shared data FRAMES can read. Nothing was imported.`);
    if (!board.objects.some(({ id, incarnation }) => id === card.objectId && incarnation === card.incarnation)) throw new BoardError(`The archive's ${name} holds shared data of a card that is not on the board. Nothing was imported.`);
    if (name !== `shared-state/${sharedStateName(board.id, card)}.json`) throw new BoardError(`The archive's ${name} is not the file of the card it names. Nothing was imported.`);
    const there = await readFile(join(folder, name)).catch(() => undefined);
    if (there && !there.equals(bytes)) throw new BoardError(`${join(folder, name)} already exists and holds different data. Nothing was imported.`);
  }
  for (const name of manifest.debates) {
    const record = readDebateRecord((await readZipEntry(source, entry(name))).toString('utf8'));
    if (!validArchivedDebate(record, board, basename(name))) throw new BoardError(`The archive's ${name} is not a debate record FRAMES can read for this board. Nothing was imported.`);
  }
  // Owning the project keeps a FRAMES from starting in it, so none can create a board for this one to replace.
  const owned = await acquireHostLock(project);
  if (owned.reused) throw new BoardError(`FRAMES is open in ${project}. Stop it, then import again. Nothing was imported.`);
  try {
    await refuseBoard();
    const archivedDebates = new Set(manifest.debates);
    for await (const { name } of debateRecordsIn(folder, board.id)) {
      if (!archivedDebates.has(name)) {
        throw new BoardError('This folder already holds debates for this board that are absent from the archive. Import into a new folder. Nothing was imported.');
      }
    }
    for (const name of manifest.debates) {
      const there = await readFile(join(folder, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (there && !there.equals(await readZipEntry(source, entry(name)))) throw new BoardError(`${join(folder, name)} already exists and holds different data. Nothing was imported.`);
    }
    await mkdir(join(folder, 'assets'), { recursive: true });
    for (const asset of assets) await writeFileAtomic(join(folder, asset.path), await readZipEntry(source, entry(asset.path)));
    if (manifest.sharedState.length) await mkdir(join(folder, 'shared-state'), { recursive: true });
    for (const name of manifest.sharedState) await writeFileAtomic(join(folder, name), await readZipEntry(source, entry(name)));
    if (manifest.debates.length) {
      await ignoreInFrames(folder, ['debates/']);
      await mkdir(join(folder, 'debates'), { recursive: true });
      for (const name of manifest.debates) await writeFileAtomic(join(folder, name), await readZipEntry(source, entry(name)));
    }
    // The board comes last: until it is there, a failed import leaves no board for FRAMES to open.
    await writeFileAtomic(boardFile, serializeBoard(board));
    // The board is saved by now or the import has its own error to report. A lock left behind is taken over by the next start.
  } finally { await owned.release().catch(() => { /* Another program holds the lock file. */ }); }
  return { title: board.title, objects: board.objects.length, files: assets.length };
}
