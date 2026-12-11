import { randomUUID } from 'node:crypto';
import { createObject } from '../domain/object-defaults.ts';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ASSET_TYPES, HTML_TYPE, MARKDOWN_TYPE, MAX_ASSET_BYTES, MAX_DOCUMENT_IMAGES, isImageType, versionOf, type Board, type Command, type NewAsset } from '../domain/board.ts';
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
  const first = within.split(sep, 1).join('').toLowerCase();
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

/** Where Codex saves the images it generates: `generated_images` in its home folder. */
const generatedImagesFolder = () => join(process.env['CODEX_HOME'] || join(homedir(), '.codex'), 'generated_images');
const generatedTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const within = (root: string, file: string) => {
  const from = relative(root, file);
  return Boolean(from) && from !== '..' && !from.startsWith('..' + sep) && !isAbsolute(from);
};

/** An absolute path to a PNG, JPEG, GIF or WebP file inside Codex's generated-images folder, once links are resolved. */
async function generatedImage(path: string) {
  const refused = () => pathRefused(path);
  if (!isAbsolute(path) || path.includes('\0') || (process.platform === 'win32' && resolve(path).slice(2).includes(':'))) throw refused();
  if (!generatedTypes.has(extensionTypes.get(extname(path).toLowerCase()) ?? '')) throw refused();
  const requested = resolve(path), configured = resolve(generatedImagesFolder());
  const root = await realpath(configured).catch(() => undefined);
  if (!root || !(within(configured, requested) || within(root, requested))) throw refused();
  let actual: string;
  try { actual = await realpath(requested); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw new WriteError(404, 'file_not_found', 'There is no file at this path.', { path });
    throw refused();
  }
  if (!within(root, actual)) throw refused();
  return { requested, actual };
}

const SVG_TYPE = 'image/svg+xml';
const rendersTypes = new Set([...generatedTypes, SVG_TYPE]);
const pathRefused = (path: string) => new WriteError(403, 'path_refused', 'Use a file inside the project, outside .frames, an image in .frames/renders, or an image Codex generated.', { path });

/**
 * An image in `.frames/renders`, the scratch folder for charts and diagrams an agent renders, so the project folder stays clean.
 * Nothing else in `.frames` is reachable: the folder itself must really sit in `.frames`, and the file in the folder, once links are resolved.
 */
async function rendersImage(project: string, root: string, path: string) {
  if (path.includes('\0') || (process.platform === 'win32' && resolve(project, path).slice(2).includes(':'))) throw pathRefused(path);
  const requested = resolve(project, path);
  if (!rendersTypes.has(extensionTypes.get(extname(requested).toLowerCase()) ?? '')) throw pathRefused(path);
  if (!within(join(project, '.frames', 'renders'), requested) && !within(join(root, '.frames', 'renders'), requested)) throw pathRefused(path);
  const notFound = () => new WriteError(404, 'file_not_found', 'There is no file at this path.', { path });
  const state = await realpath(join(root, '.frames')).catch(() => undefined);
  const renders = state && await realpath(join(state, 'renders')).catch(() => undefined);
  if (!state || !renders) throw notFound();
  if (!within(root, state) || !within(state, renders)) throw pathRefused(path);
  let actual: string;
  try { actual = await realpath(requested); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw notFound();
    throw pathRefused(path);
  }
  if (!within(renders, actual)) throw pathRefused(path);
  return { requested, actual };
}

/** A name a document can use for an image: relative, without folders that climb, a scheme or a query. */
function referenceName(name: string) {
  if (!name || name.length > 200 || /[\\\0?#:]/.test(name) || name.startsWith('/') || name.split('/').some(part => part === '..' || part === '')) {
    invalid('arguments/as', 'Use a relative file name such as hero.png.');
  }
  return name;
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
    case 'image/svg+xml': return /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*|<!--[^]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg(?:\s|>)/i.test(bytes.toString('utf8'));
    default: return true;
  }
}

export async function attachAsset(store: ProjectStore, board: Board, args: Record<string, unknown>): Promise<WritePlan> {
  const { path, text, name, objectId, x, y, width, height, parent, as } = args as {
    path?: string; as?: string; text?: string; name?: string; objectId?: string;
    x?: number; y?: number; width?: number; height?: number; parent?: string | null;
  };
  if (path === undefined ? text === undefined || !name : !path || text !== undefined || name !== undefined) {
    invalid('arguments/path', 'Send either a file path or inline text and its name.');
  }
  const existing = objectId === undefined ? undefined : board.objects.find(item => item.id === objectId);
  if (objectId !== undefined && !existing) missing(board, objectId);
  if (parent && !board.objects.some(item => item.id === parent)) missing(board, parent);
  const root = path === undefined ? store.project : await realpath(store.project);
  const file = path === undefined ? undefined : await projectFile(store.project, root, path).catch(error => {
    // Images may also come from the renders folder in .frames, or by absolute path from Codex's generated images.
    if (error instanceof WriteError && error.code === 'path_refused') return rendersImage(store.project, root, path).catch(second => {
      if (second instanceof WriteError && second.code === 'path_refused') return generatedImage(path);
      throw second;
    });
    throw error;
  });
  const reference = as === undefined ? undefined : referenceName(as);
  const filename = file ? basename(file.requested) : name!;
  if (/[\\/]/.test(filename)) invalid('arguments/name', 'Use a file name without a folder.');
  const mediaType = extensionTypes.get(extname(filename).toLowerCase());
  const unsupported = () => new WriteError(415, 'unsupported_file', 'Use a supported image, Markdown or HTML file.', { path, mediaType });
  // Text can carry an SVG, which is text, but no other image.
  if (!mediaType || (!file && isImageType(mediaType) && mediaType !== SVG_TYPE)) throw unsupported();
  const bytes = file ? await sourceBytes(file.actual, path!) : Buffer.from(text!);
  if (!imageMatches(bytes, mediaType)) throw unsupported();
  const type = isImageType(mediaType) ? 'image' : 'document';
  if (existing?.type === 'document' && type === 'image') {
    return attachToDocument(store, existing, bytes, mediaType, filename, reference ?? filename, board, { x, y, width, height, parent });
  }
  if (reference !== undefined) invalid('arguments/as', 'Name an image for a document: send objectId of a Markdown or HTML document.');
  if (existing && existing.type !== type) throw new WriteError(422, 'invalid_change', 'Replace an image with an image or a document with a document.', { id: existing.id });

  const geometry = Object.fromEntries(Object.entries({ x, y, width, height }).filter(([, value]) => value !== undefined));
  // One command registers the source, and replacement can also change placement.
  const cardCommands = existing ? 2 + Number(parent !== undefined) + Number(Object.keys(geometry).length > 0) : 1;
  const imageLimit = writeLimit - 1 - cardCommands;
  const asset = await store.addAsset(bytes, mediaType, filename);
  const assets: NewAsset[] = [asset];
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

/** Registers an image and lets the document name it by `reference`, without touching the document's source. */
async function attachToDocument(store: ProjectStore, existing: Board['objects'][number], bytes: Buffer, mediaType: string, filename: string, reference: string, board: Board, placement: Record<string, unknown>): Promise<WritePlan> {
  const source = typeof existing.content.assetId === 'string' ? board.assets[existing.content.assetId] : undefined;
  if (!source || (source.mediaType !== HTML_TYPE && source.mediaType !== MARKDOWN_TYPE)) invalid('arguments/objectId', 'Send the ID of a Markdown or HTML document.');
  if (Object.values(placement).some(value => value !== undefined)) invalid('arguments/objectId', 'Placement does not apply to an image attached to a document.');
  if (source.mediaType === HTML_TYPE && !generatedTypes.has(mediaType)) {
    throw new WriteError(415, 'unsupported_file', 'An HTML document shows PNG, JPEG, GIF or WebP images. Write an SVG straight into its source with edit_document.', { mediaType });
  }
  const images = { ...(existing.content.images as Record<string, string> | undefined) };
  if (!Object.hasOwn(images, reference) && Object.keys(images).length >= MAX_DOCUMENT_IMAGES) {
    throw new WriteError(413, 'too_large', 'A document can show up to 500 images.', { limit: MAX_DOCUMENT_IMAGES });
  }
  const asset = await store.addAsset(bytes, mediaType, filename);
  images[reference] = asset.id;
  return {
    commands: [
      { type: 'asset', asset },
      { type: 'set', objectId: existing.id, field: 'images', value: images, expected: versionOf(existing, 'images'), incarnation: existing.incarnation },
    ],
    result: { objectId: existing.id, assetId: asset.id, mediaType, reference },
  };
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
