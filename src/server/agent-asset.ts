import { randomUUID } from 'node:crypto';
import { createObject } from '../domain/object-defaults.ts';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { ASSET_TYPES, HTML_TYPE, MARKDOWN_TYPE, MAX_ASSET_BYTES, isImageType, versionOf, type Board, type Command, type NewAsset } from '../domain/board.ts';
import { imagePaths } from '../domain/markdown-images.ts';
import { invalid, missing, nextPosition, WriteError, writeLimit, type WritePlan } from './agent-write-common.ts';
import { applyEdits, EditFailure, sourceStats, type Edit } from './document-source.ts';
import { storeSources } from './agent-board-view.ts';
import type { ProjectStore } from './store.ts';

const extensionTypes = new Map(Object.entries(ASSET_TYPES).map(([type, extension]) => ['.' + extension, type]));
extensionTypes.set('.jpeg', 'image/jpeg');
extensionTypes.set('.htm', HTML_TYPE);
extensionTypes.set('.markdown', MARKDOWN_TYPE);

function projectPath(root: string, file: string): boolean {
  const within = relative(root, file);
  const first = within.split(sep)[0].toLowerCase();
  return Boolean(first) && first !== '..' && first !== '.frames' && !isAbsolute(within);
}

async function projectFile(project: string, root: string, path: string) {
  const requested = resolve(project, path);
  function refused(): never { throw new WriteError(403, 'path_refused', 'Use a file inside the project, outside .frames.', { path }); }
  function notFound(): never { throw new WriteError(404, 'file_not_found', 'There is no file at this path.', { path }); }
  if (!projectPath(project, requested) && !projectPath(root, requested)) refused();
  if (path.includes('\0') || (process.platform === 'win32' && requested.slice(2).includes(':'))) refused();
  let actual: string;
  try { actual = await realpath(requested); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) notFound();
    refused();
  }
  if (!projectPath(root, actual)) refused();
  // Check the real state directory too, in case .frames itself is a junction.
  const state = await realpath(resolve(root, '.frames'));
  const fromState = relative(state, actual);
  if (!fromState || (!isAbsolute(fromState) && fromState !== '..' && !fromState.startsWith('..' + sep))) refused();
  return { requested, actual };
}

async function sourceBytes(actual: string, path: string): Promise<Buffer> {
  const file = await open(actual, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new WriteError(404, 'file_not_found', 'There is no file at this path.', { path });
    throw error;
  });
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new WriteError(404, 'file_not_found', 'The path does not name a file.', { path });
    const tooLarge = () => new WriteError(413, 'too_large', 'Files can be up to 25 MB.', { limit: MAX_ASSET_BYTES });
    if (stat.size > MAX_ASSET_BYTES) throw tooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      size += chunk.length;
      if (size > MAX_ASSET_BYTES) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    await file.close();
  }
}

function imageMatches(bytes: Buffer, type: string) {
  switch (type) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    case 'image/jpeg': return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
    case 'image/gif': return /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6));
    case 'image/webp': return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    case 'image/svg+xml': return /<svg(?:\s|>)/i.test(bytes.toString('utf8'));
    default: return true;
  }
}

export async function attachAsset(store: ProjectStore, board: Board, args: Record<string, unknown>): Promise<WritePlan> {
  const { path, text, name, objectId, x, y, width, height, parent } = args as {
    path?: string; text?: string; name?: string; objectId?: string;
    x?: number; y?: number; width?: number; height?: number; parent?: string | null;
  };
  if (path === undefined ? text === undefined || !name : !path || text !== undefined || name !== undefined) {
    invalid('arguments/path', 'Send either a file path or inline text and its name.');
  }
  const existing = objectId === undefined ? undefined : board.objects.find(item => item.id === objectId);
  if (objectId !== undefined && !existing) missing(board, objectId);
  if (parent && !board.objects.some(item => item.id === parent)) missing(board, parent);
  const root = path === undefined ? store.project : await realpath(store.project);
  const file = path === undefined ? undefined : await projectFile(store.project, root, path);
  const filename = file ? basename(file.requested) : name!;
  if (/[\\/]/.test(filename)) invalid('arguments/name', 'Use a file name without a folder.');
  const mediaType = extensionTypes.get(extname(filename).toLowerCase());
  const unsupported = () => new WriteError(415, 'unsupported_file', 'Use a supported image, Markdown or HTML file.', { path, mediaType });
  if (!mediaType || (!file && isImageType(mediaType))) throw unsupported();
  const bytes = file ? await sourceBytes(file.actual, path!) : Buffer.from(text!);
  if (!imageMatches(bytes, mediaType)) throw unsupported();
  const type = isImageType(mediaType) ? 'image' : 'document';
  if (existing && existing.type !== type) throw new WriteError(422, 'invalid_change', 'Replace an image with an image or a document with a document.', { id: existing.id });

  const geometry = Object.fromEntries(Object.entries({ x, y, width, height }).filter(([, value]) => value !== undefined));
  // One command registers the source, and replacement can also change placement.
  const cardCommands = existing ? 2 + Number(parent !== undefined) + Number(Object.keys(geometry).length > 0) : 1;
  const imageLimit = writeLimit - 1 - cardCommands;
  const assets: NewAsset[] = [await store.addAsset(bytes, mediaType, filename)];
  const asset = assets[0];
  const images: Record<string, string> = Object.create(null);
  if (file && mediaType === MARKDOWN_TYPE) {
    const paths = imagePaths(bytes.toString('utf8'));
    for (const reference of paths) {
      if (reference.length > 1000 || isAbsolute(reference)) continue;
      let decoded: string;
      try { decoded = decodeURI(reference); } catch { continue; }
      if (isAbsolute(decoded)) continue;
      const imageType = extensionTypes.get(extname(decoded).toLowerCase());
      if (!imageType || !isImageType(imageType)) continue;
      const image = await projectFile(store.project, root, resolve(dirname(file.requested), decoded)).catch(error => {
        if (error instanceof WriteError && ['path_refused', 'file_not_found'].includes(error.code)) return undefined;
        throw error;
      });
      if (!image) continue;
      const data = await sourceBytes(image.actual, reference);
      if (!imageMatches(data, imageType)) continue;
      if (assets.length - 1 >= imageLimit) throw new WriteError(413, 'too_large', 'The document refers to too many images.', { limit: imageLimit });
      const attached = await store.addAsset(data, imageType, basename(image.requested));
      assets.push(attached);
      images[reference] = attached.id;
    }
  }
  const commands: Command[] = assets.map(asset => ({ type: 'asset', asset }));
  const fresh = existing ? undefined : createObject(randomUUID(), type, {
    x: x ?? (parent ? 32 : nextPosition(board).x), y: y ?? (parent ? 32 : 40), parent,
    width: width ?? (type === 'document' ? 560 : 320), height: height ?? (type === 'document' ? 720 : 240),
  });
  if (fresh) {
    fresh.content.assetId = asset.id;
    if (type === 'document') fresh.content.images = images;
    commands.push({ type: 'create', object: fresh });
  } else if (existing) {
    const fields = { assetId: asset.id, images: type === 'document' ? images : undefined, parent, geometry: Object.keys(geometry).length ? geometry : undefined };
    for (const field of ['assetId', 'images', 'parent', 'geometry'] as const) {
      const value = fields[field];
      if (value !== undefined) commands.push({ type: 'set', objectId: existing.id, field, value, expected: versionOf(existing, field), incarnation: existing.incarnation });
    }
  }
  return { commands, result: { objectId: fresh?.id ?? objectId, assetId: asset.id, mediaType } };
}

/** Replaces text in a document's source: pairs apply in order and all must match once, or nothing changes. */
export async function editDocument(store: ProjectStore, board: Board, args: Record<string, unknown>): Promise<WritePlan> {
  const { id, edits } = args as { id: string; edits: Edit[] };
  const existing = board.objects.find(item => item.id === id);
  if (!existing) missing(board, id);
  const file = existing.type === 'document' && typeof existing.content.assetId === 'string' && Object.hasOwn(board.assets, existing.content.assetId)
    ? board.assets[existing.content.assetId] : undefined;
  if (!file || (file.mediaType !== HTML_TYPE && file.mediaType !== MARKDOWN_TYPE)) invalid('arguments/id', 'Send the ID of a Markdown or HTML document.');
  edits.forEach((edit, index) => {
    if (edit.old === '') invalid(`arguments/edits/${index}/old`, 'Send the text to replace.');
  });
  const source = await storeSources(store)(file.id);
  if (source === undefined) throw new WriteError(404, 'file_not_found', `The source file for ${JSON.stringify(id)} is missing.`, { id, assetId: file.id });
  let changed: string;
  try { changed = applyEdits(source, edits); }
  catch (error) {
    if (!(error instanceof EditFailure)) throw error;
    throw new WriteError(422, 'edit_failed', error.message, { edit: error.index, found: error.found, ...(error.lines.length ? { lines: error.lines } : {}) });
  }
  if (changed === source) invalid('arguments/edits', 'The edits leave the document unchanged.');
  const asset = await store.addAsset(Buffer.from(changed), file.mediaType, file.name);
  const images = existing.content.images ?? {};
  return {
    commands: [
      { type: 'asset', asset },
      { type: 'set', objectId: id, field: 'assetId', value: asset.id, expected: versionOf(existing, 'assetId'), incarnation: existing.incarnation },
      { type: 'set', objectId: id, field: 'images', value: images, expected: versionOf(existing, 'images'), incarnation: existing.incarnation },
    ],
    result: { objectId: id, assetId: asset.id, mediaType: file.mediaType, edits: edits.length, ...sourceStats(changed) },
  };
}
