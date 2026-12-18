import { open } from 'node:fs/promises';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { BoardError } from '../domain/board.ts';

/**
 * The ZIP container FRAMES archives use: stored or deflated files, no encryption, no folders.
 * A package is plain ZIP while every size, offset and count fits its 32- and 16-bit fields, and ZIP64 only past that.
 */
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50;
const MARK16 = 0xffff, MARK32 = 0xffffffff, ZIP64_FIELD = 1;
/** The ZIP64 end record is 56 bytes; its extensible data sector, which FRAMES never writes, is read past but at most this long. */
const END64_SIZE = 56, MAX_END64_DATA = 4096;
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

/** A 64-bit number from a package, which must be one a JavaScript number holds exactly. */
function wide(bytes: Buffer, at: number, what: string): number {
  const value = bytes.readBigUInt64LE(at);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw damaged(what);
  return Number(value);
}

/**
 * Where the file list ends and what it holds. The end record's fields hold the numbers, except those it marks with all ones:
 * the ZIP64 end record, which the locator just before the end record points to, holds those, and must agree on the rest.
 */
async function endOfDirectory(source: ZipSource, endAt: number, count16: number, size32: number, at32: number) {
  const marked = count16 === MARK16 || size32 === MARK32 || at32 === MARK32;
  const locator = endAt >= 20 ? await source.read(endAt - 20, 20) : Buffer.alloc(0);
  const present = locator.length === 20 && locator.readUInt32LE(0) === LOCATOR64;
  if (!present) {
    if (marked) throw damaged('its ZIP64 end record is missing.');
    return { count: count16, directorySize: size32, directoryAt: at32, limit: endAt };
  }
  if (locator.readUInt32LE(4) !== 0 || locator.readUInt32LE(16) !== 1) throw damaged('it is split across several files.');
  const recordAt = wide(locator, 8, 'its ZIP64 end record is damaged.'), locatorAt = endAt - 20;
  if (recordAt + END64_SIZE > locatorAt) throw damaged('its ZIP64 end record is damaged.');
  const record = await source.read(recordAt, END64_SIZE);
  const recordSize = record.length === END64_SIZE && record.readUInt32LE(0) === END64 ? wide(record, 4, 'its ZIP64 end record is damaged.') : -1;
  if (recordSize < END64_SIZE - 12 || recordSize > END64_SIZE - 12 + MAX_END64_DATA || recordAt + 12 + recordSize > locatorAt) throw damaged('its ZIP64 end record is damaged.');
  if (record.readUInt32LE(16) !== 0 || record.readUInt32LE(20) !== 0) throw damaged('it is split across several files.');
  const listError = 'its file list is damaged.';
  const countOnDisk = wide(record, 24, listError), count = wide(record, 32, listError), directorySize = wide(record, 40, listError), directoryAt = wide(record, 48, listError);
  if (countOnDisk !== count) throw damaged('it is split across several files.');
  if ((count16 !== MARK16 && count16 !== count) || (size32 !== MARK32 && size32 !== directorySize) || (at32 !== MARK32 && at32 !== directoryAt)) throw damaged('its ZIP64 end record does not match its file list.');
  return { count, directorySize, directoryAt, limit: recordAt };
}

/**
 * The sizes and local header position of a file list entry. A 64-bit value is used where, and only where, its 32-bit field is all ones,
 * in the order the ZIP64 extra field lists them; any other extra field content is refused.
 */
function sizesOf(directory: Buffer, at: number, extra: Buffer) {
  let size = directory.readUInt32LE(at + 24), compressedSize = directory.readUInt32LE(at + 20), localAt = directory.readUInt32LE(at + 42);
  const damagedExtra = () => damaged('its ZIP64 extra field is damaged.');
  let field: Buffer | undefined;
  for (let position = 0; position < extra.length;) {
    if (position + 4 > extra.length) throw damagedExtra();
    const length = extra.readUInt16LE(position + 2);
    if (position + 4 + length > extra.length) throw damagedExtra();
    if (extra.readUInt16LE(position) === ZIP64_FIELD) {
      if (field) throw damagedExtra();
      field = extra.subarray(position + 4, position + 4 + length);
    }
    position += 4 + length;
  }
  const marked = [size, compressedSize, localAt].filter(value => value === MARK32).length;
  if ((field?.length ?? 0) !== marked * 8) throw damagedExtra();
  let next = 0;
  const value = (found: number) => found === MARK32 ? wide(field!, 8 * next++, 'its ZIP64 extra field is damaged.') : found;
  size = value(size); compressedSize = value(compressedSize); localAt = value(localAt);
  return { size, compressedSize, localAt };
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
  const endAt = source.size - tail.length + end;
  if (tail.readUInt16LE(end + 4) !== 0 || tail.readUInt16LE(end + 6) !== 0 || tail.readUInt16LE(end + 8) !== tail.readUInt16LE(end + 10)) throw damaged('it is split across several files.');
  const { count, directorySize, directoryAt, limit } = await endOfDirectory(source, endAt, tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16));
  if (count > limits.maxEntries) throw damaged(`it holds ${count} files, more than a board can.`);
  if (directorySize > MAX_CENTRAL_DIRECTORY || directoryAt + directorySize > limit || count * 46 > directorySize) throw damaged('its file list is damaged.');
  const directory = await source.read(directoryAt, directorySize);
  if (directory.length !== directorySize) throw damaged('its file list is damaged.');
  const entries: ZipEntry[] = [], names = new Set<string>();
  let at = 0, total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== CENTRAL) throw damaged('its file list is damaged.');
    const flags = directory.readUInt16LE(at + 8), method = directory.readUInt16LE(at + 10), crc = directory.readUInt32LE(at + 16);
    const nameLength = directory.readUInt16LE(at + 28), extraLength = directory.readUInt16LE(at + 30), skip = extraLength + directory.readUInt16LE(at + 32);
    const madeBy = directory.readUInt16LE(at + 4) >> 8, attributes = directory.readUInt32LE(at + 38);
    if (at + 46 + nameLength + skip > directory.length) throw damaged('its file list is damaged.');
    if (directory.readUInt16LE(at + 34) !== 0) throw damaged('it is split across several files.');
    const { size, compressedSize, localAt } = sizesOf(directory, at, directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength));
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

const u64 = (value: number) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(value)); return bytes; };
/** A ZIP64 extra field holding these values in this order. */
const zip64Field = (...values: number[]) => {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(ZIP64_FIELD, 0); head.writeUInt16LE(values.length * 8, 2);
  return Buffer.concat([head, ...values.map(u64)]);
};

/** Where ZIP64 starts. The defaults are the format's own: a size or offset of 4 GB, or 65,535 files. Tests lower them to reach ZIP64 without writing gigabytes. */
export interface ZipOptions { zip64?: { value?: number; entries?: number } }

/**
 * Writes the files as one package, reading each only as it is written, so a board's files are never all in memory together.
 * The package is plain ZIP unless a size, an offset or the file count is too large for its field; those, and only those, are written in 64 bits.
 */
export async function* writeZip(files: Iterable<ZipFile>, options: ZipOptions = {}): AsyncGenerator<Buffer> {
  const bigValue = options.zip64?.value ?? MARK32, bigCount = options.zip64?.entries ?? MARK16;
  const directory: Buffer[] = [];
  let offset = 0, count = 0;
  for (const file of files) {
    const bytes = await file.read(), name = Buffer.from(file.name, 'utf8');
    const deflated = file.store ? undefined : deflateRawSync(bytes);
    const packed = deflated && deflated.length < bytes.length ? deflated : bytes, method = packed === bytes ? STORED : DEFLATED;
    const crc = crc32(bytes);
    const bigSizes = bytes.length >= bigValue || packed.length >= bigValue, bigOffset = offset >= bigValue;
    const localExtra = bigSizes ? zip64Field(bytes.length, packed.length) : Buffer.alloc(0);
    const extra = bigSizes || bigOffset ? zip64Field(...bigSizes ? [bytes.length, packed.length] : [], ...bigOffset ? [offset] : []) : Buffer.alloc(0);
    const version = extra.length ? 45 : 20;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0); header.writeUInt16LE(bigSizes ? 45 : 20, 4); header.writeUInt16LE(UTF8_NAMES, 6); header.writeUInt16LE(method, 8);
    header.writeUInt16LE(0, 10); header.writeUInt16LE(DOS_DATE, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(bigSizes ? MARK32 : packed.length, 18); header.writeUInt32LE(bigSizes ? MARK32 : bytes.length, 22);
    header.writeUInt16LE(name.length, 26); header.writeUInt16LE(localExtra.length, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(CENTRAL, 0); entry.writeUInt16LE(version, 4); entry.writeUInt16LE(version, 6); entry.writeUInt16LE(UTF8_NAMES, 8); entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(DOS_DATE, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(bigSizes ? MARK32 : packed.length, 20); entry.writeUInt32LE(bigSizes ? MARK32 : bytes.length, 24);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt16LE(extra.length, 30); entry.writeUInt32LE(bigOffset ? MARK32 : offset, 42);
    directory.push(entry, name, extra); count++;
    yield header; yield name; yield localExtra; yield packed;
    offset += 30 + name.length + localExtra.length + packed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  const bigEnd = count >= bigCount || central.length >= bigValue || offset >= bigValue;
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(count >= bigCount ? MARK16 : count, 8); end.writeUInt16LE(count >= bigCount ? MARK16 : count, 10);
  end.writeUInt32LE(central.length >= bigValue ? MARK32 : central.length, 12); end.writeUInt32LE(offset >= bigValue ? MARK32 : offset, 16);
  yield central;
  if (bigEnd) {
    const record = Buffer.alloc(END64_SIZE), locator = Buffer.alloc(20);
    record.writeUInt32LE(END64, 0); record.writeBigUInt64LE(BigInt(END64_SIZE - 12), 4); record.writeUInt16LE(45, 12); record.writeUInt16LE(45, 14);
    for (const [index, value] of [count, count, central.length, offset].entries()) record.writeBigUInt64LE(BigInt(value), 24 + 8 * index);
    locator.writeUInt32LE(LOCATOR64, 0); locator.writeBigUInt64LE(BigInt(offset + central.length), 8); locator.writeUInt32LE(1, 16);
    yield record; yield locator;
  }
  yield end;
}
