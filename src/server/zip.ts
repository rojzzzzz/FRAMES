import { open } from 'node:fs/promises';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { BoardError } from '../domain/board.ts';

/** The ZIP container FRAMES archives use: stored or deflated files, no encryption, no ZIP64, no folders. */
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const STORED = 0, DEFLATED = 8;
const UTF8_NAMES = 0x0800, ENCRYPTED = 0x0001;
/** 1980-01-01 00:00: archives of the same board differ only where their manifest does. */
const DOS_DATE = 0x21;
const MAX_CENTRAL_DIRECTORY = 16 * 1024 * 1024;
const SYMLINK = 0o120000, FILE_TYPE = 0o170000;

const damaged = (what: string) => new BoardError(`This file is not a FRAMES archive: ${what}`);

/** Where a package's bytes come from: a file read piece by piece, or bytes already in memory. */
export interface ZipSource { readonly size: number; read(offset: number, length: number): Promise<Buffer> }
export const bufferSource = (bytes: Buffer): ZipSource => ({ size: bytes.length, read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)) });
export async function fileSource<T>(path: string, use: (source: ZipSource) => Promise<T>): Promise<T> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    return await use({ size, read: async (offset, length) => {
      const buffer = Buffer.alloc(Math.min(length, Math.max(0, size - offset)));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return buffer.subarray(0, bytesRead);
    } });
  } finally { await handle.close(); }
}

export interface ZipEntry { name: string; size: number; compressedSize: number; method: number; crc: number; dataStart: number }
export interface ZipLimits {
  maxEntries: number;
  /** The most bytes the named file may hold once unpacked; undefined refuses the name. */
  maxBytes(name: string): number | undefined;
  /** The most bytes all files may hold together once unpacked. */
  maxTotal: number;
  /** Why the name is not one this package may hold. */
  refuse(name: string): string | undefined;
}

/** The files of a package, checked against `limits` before any file is unpacked. Throws a plain explanation of what is wrong. */
export async function listZip(source: ZipSource, limits: ZipLimits): Promise<ZipEntry[]> {
  if (source.size < 22) throw damaged('it is not a ZIP package.');
  const tail = await source.read(Math.max(0, source.size - 22 - 0xffff), Math.min(source.size, 22 + 0xffff));
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw damaged('it is not a ZIP package, or it was cut short.');
  const count = tail.readUInt16LE(end + 10), directorySize = tail.readUInt32LE(end + 12), directoryAt = tail.readUInt32LE(end + 16);
  const endAt = source.size - tail.length + end;
  if (count === 0xffff || directorySize === 0xffffffff || directoryAt === 0xffffffff) throw damaged('ZIP64 packages are not supported.');
  if (tail.readUInt16LE(end + 4) !== 0 || tail.readUInt16LE(end + 6) !== 0 || tail.readUInt16LE(end + 8) !== count) throw damaged('it is split across several files.');
  if (count > limits.maxEntries) throw damaged(`it holds ${count} files, more than a board can.`);
  if (directorySize > MAX_CENTRAL_DIRECTORY || directoryAt + directorySize > endAt) throw damaged('its file list is damaged.');
  const directory = await source.read(directoryAt, directorySize);
  if (directory.length !== directorySize) throw damaged('its file list is damaged.');
  const entries: ZipEntry[] = [], names = new Set<string>();
  let at = 0, total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== CENTRAL) throw damaged('its file list is damaged.');
    const flags = directory.readUInt16LE(at + 8), method = directory.readUInt16LE(at + 10), crc = directory.readUInt32LE(at + 16);
    const compressedSize = directory.readUInt32LE(at + 20), size = directory.readUInt32LE(at + 24);
    const nameLength = directory.readUInt16LE(at + 28), skip = directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
    const madeBy = directory.readUInt16LE(at + 4) >> 8, attributes = directory.readUInt32LE(at + 38), localAt = directory.readUInt32LE(at + 42);
    if (at + 46 + nameLength + skip > directory.length) throw damaged('its file list is damaged.');
    let name: string;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(directory.subarray(at + 46, at + 46 + nameLength)); }
    catch { throw damaged('a file name is not valid text.'); }
    at += 46 + nameLength + skip;
    const refusal = limits.refuse(name);
    if (refusal) throw new BoardError(refusal);
    if (names.has(name)) throw new BoardError(`The archive lists ${name} twice. Nothing was imported.`);
    names.add(name);
    if (flags & ENCRYPTED) throw new BoardError(`${name} is encrypted. FRAMES archives are not encrypted. Nothing was imported.`);
    if (method !== STORED && method !== DEFLATED) throw new BoardError(`${name} uses a compression this FRAMES does not support. Nothing was imported.`);
    if (madeBy === 3 && ((attributes >>> 16) & FILE_TYPE) === SYMLINK) throw new BoardError(`${name} is a link, not a file. Nothing was imported.`);
    const allowed = limits.maxBytes(name);
    if (allowed === undefined || size > allowed) throw new BoardError(`${name} is larger than a FRAMES archive may hold. Nothing was imported.`);
    total += size;
    if (total > limits.maxTotal) throw new BoardError('The archive holds more than FRAMES can import. Nothing was imported.');
    if (method === STORED ? compressedSize !== size : compressedSize > size + (size >> 6) + 1024) throw new BoardError(`${name} has inconsistent sizes. Nothing was imported.`);
    const local = await source.read(localAt, 30);
    if (local.length < 30 || local.readUInt32LE(0) !== LOCAL) throw damaged('a file is missing from it.');
    const localName = await source.read(localAt + 30, local.readUInt16LE(26));
    if (localName.toString('utf8') !== name) throw damaged(`the entry for ${name} does not match its file list.`);
    entries.push({ name, size, compressedSize, method, crc, dataStart: localAt + 30 + local.readUInt16LE(26) + local.readUInt16LE(28) });
  }
  // Files that share bytes are the "overlapping files" way of making a small package unpack into a huge one.
  const spans = entries.map(entry => [entry.dataStart, entry.dataStart + entry.compressedSize] as const).sort((a, b) => a[0] - b[0]);
  spans.forEach(([start, finish], index) => {
    if (finish > directoryAt || (index > 0 && start < spans[index - 1]![1])) throw damaged('its files overlap or run past the end.');
  });
  return entries;
}

/** The bytes of one listed file, unpacked no further than it declared and checked against its recorded size and checksum. */
export async function readZipEntry(source: ZipSource, entry: ZipEntry): Promise<Buffer> {
  const packed = await source.read(entry.dataStart, entry.compressedSize);
  if (packed.length !== entry.compressedSize) throw damaged(`${entry.name} is cut short.`);
  let bytes: Buffer;
  if (entry.method === STORED) bytes = packed;
  else {
    try { bytes = inflateRawSync(packed, { maxOutputLength: Math.max(1, entry.size) }); }
    catch { throw new BoardError(`${entry.name} is damaged or unpacks to more than it declares. Nothing was imported.`); }
  }
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new BoardError(`${entry.name} is damaged: it does not match its recorded checksum. Nothing was imported.`);
  return bytes;
}

export interface ZipFile { name: string; read(): Promise<Buffer>; /** Skip compression for files that are already compressed. */ store?: boolean }

/** Writes the files as one package, reading each only as it is written, so a board's files are never all in memory together. */
export async function* writeZip(files: Iterable<ZipFile>): AsyncGenerator<Buffer> {
  const directory: Buffer[] = [];
  let offset = 0, count = 0;
  for (const file of files) {
    const bytes = await file.read(), name = Buffer.from(file.name, 'utf8');
    const deflated = file.store ? undefined : deflateRawSync(bytes);
    const packed = deflated && deflated.length < bytes.length ? deflated : bytes, method = packed === bytes ? STORED : DEFLATED;
    const crc = crc32(bytes);
    if (offset + packed.length > 0xfffffff0 || count >= 0xfffe) throw new BoardError('This board is too large for one .frames archive (4 GB).');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(UTF8_NAMES, 6); header.writeUInt16LE(method, 8);
    header.writeUInt16LE(0, 10); header.writeUInt16LE(DOS_DATE, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(CENTRAL, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(UTF8_NAMES, 8); entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(DOS_DATE, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(bytes.length, 24);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    directory.push(entry, name); count++;
    yield header; yield name; yield packed;
    offset += 30 + name.length + packed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  yield central; yield end;
}
