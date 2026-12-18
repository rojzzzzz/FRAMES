import { crc32 } from 'node:zlib';

/** Hand-built ZIP packages, written byte by byte and independent of the product's writer, so ZIP64 can be read and refused without gigabytes. */
const u16 = (value: number) => { const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return bytes; };
const u32 = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
const u64 = (value: number | bigint) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(value)); return bytes; };

/** A ZIP64 extended information field holding these values in this order. */
export const extra64 = (...values: (number | bigint)[]): Buffer => Buffer.concat([u16(1), u16(values.length * 8), ...values.map(u64)]);

export interface Piece {
  name: string;
  data: Buffer;
  /** Written into the file list in place of the true value; a ZIP64 marker is 0xffffffff. */
  size?: number; compressed?: number; offset?: number;
  /** The extra field of the file list entry. */
  extra?: Buffer;
}

export interface Tail {
  /** The end record's own fields; 0xffff and 0xffffffff are the ZIP64 markers. Defaults to the markers. */
  count?: number; directorySize?: number; directoryAt?: number;
  /** The ZIP64 end record's fields in place of the true ones. */
  record?: { size?: number; disk?: number; directoryDisk?: number; countOnDisk?: number; count?: number; directorySize?: number; directoryAt?: number; signature?: number };
  /** The locator's fields in place of the true ones, or false to leave it out. */
  locator?: false | { signature?: number; disk?: number; recordAt?: number; disks?: number };
  /** No ZIP64 record or locator at all, and the end record holds the true values unless given. */
  plain?: boolean;
  /** Bytes between the last file and the file list. */
  gap?: number;
}

/** A package of stored files, each as written unless the piece says otherwise. */
export function craftZip(pieces: Piece[], tail: Tail = {}): Buffer {
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let at = 0;
  for (const piece of pieces) {
    const name = Buffer.from(piece.name, 'utf8'), crc = crc32(piece.data);
    const local = Buffer.concat([u32(0x04034b50), u16(45), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(piece.data.length), u32(piece.data.length), u16(name.length), u16(0), name]);
    const extra = piece.extra ?? Buffer.alloc(0);
    directory.push(Buffer.concat([u32(0x02014b50), u16(45), u16(45), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc),
      u32(piece.compressed ?? piece.data.length), u32(piece.size ?? piece.data.length), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0),
      u32(piece.offset ?? at), name, extra]));
    parts.push(local, piece.data);
    at += local.length + piece.data.length;
  }
  if (tail.gap) { parts.push(Buffer.alloc(tail.gap)); at += tail.gap; }
  const central = Buffer.concat(directory), directoryAt = at;
  parts.push(central);
  const endAt = directoryAt + central.length;
  if (tail.plain) {
    const count = u16(tail.count ?? pieces.length);
    parts.push(Buffer.concat([u32(0x06054b50), u16(0), u16(0), count, count, u32(tail.directorySize ?? central.length), u32(tail.directoryAt ?? directoryAt), u16(0)]));
    return Buffer.concat(parts);
  }
  const record = tail.record ?? {};
  parts.push(Buffer.concat([u32(record.signature ?? 0x06064b50), u64(record.size ?? 44), u16(45), u16(45), u32(record.disk ?? 0), u32(record.directoryDisk ?? 0),
    u64(record.countOnDisk ?? pieces.length), u64(record.count ?? pieces.length), u64(record.directorySize ?? central.length), u64(record.directoryAt ?? directoryAt)]));
  if (tail.locator !== false) {
    const locator = tail.locator ?? {};
    parts.push(Buffer.concat([u32(locator.signature ?? 0x07064b50), u32(locator.disk ?? 0), u64(locator.recordAt ?? endAt), u32(locator.disks ?? 1)]));
  }
  const count = u16(tail.count ?? 0xffff);
  parts.push(Buffer.concat([u32(0x06054b50), u16(0), u16(0), count, count, u32(tail.directorySize ?? 0xffffffff), u32(tail.directoryAt ?? 0xffffffff), u16(0)]));
  return Buffer.concat(parts);
}

/** The fields of a package's end records and file list, read by the book and independently of the product's reader. */
export function describeZip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const endFields = { count: zip.readUInt16LE(end + 10), directorySize: zip.readUInt32LE(end + 12), directoryAt: zip.readUInt32LE(end + 16) };
  const hasRecord = zip.readUInt32LE(end - 20) === 0x07064b50;
  const recordAt = hasRecord ? Number(zip.readBigUInt64LE(end - 12)) : undefined;
  const field = (at: number) => Number(zip.readBigUInt64LE(at));
  const record = recordAt === undefined ? undefined : { count: field(recordAt + 32), directorySize: field(recordAt + 40), directoryAt: field(recordAt + 48) };
  const entries: { name: string; version: number; size: number; compressed: number; offset: number; extra: Buffer; localVersion: number; localExtra: Buffer }[] = [];
  let at = record?.directoryAt ?? endFields.directoryAt;
  for (let index = 0; index < (record?.count ?? endFields.count); index++) {
    const nameLength = zip.readUInt16LE(at + 28), extraLength = zip.readUInt16LE(at + 30), offset = zip.readUInt32LE(at + 42);
    const extra = zip.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
    entries.push({ name: zip.toString('utf8', at + 46, at + 46 + nameLength), version: zip.readUInt16LE(at + 6), size: zip.readUInt32LE(at + 24), compressed: zip.readUInt32LE(at + 20), offset, extra,
      localVersion: 0, localExtra: Buffer.alloc(0) });
    const entry = entries[entries.length - 1]!;
    if (offset !== 0xffffffff) {
      entry.localVersion = zip.readUInt16LE(offset + 4);
      entry.localExtra = zip.subarray(offset + 30 + zip.readUInt16LE(offset + 26), offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28));
    }
    at += 46 + nameLength + extraLength + zip.readUInt16LE(at + 32);
  }
  return { endFields, record, entries };
}
