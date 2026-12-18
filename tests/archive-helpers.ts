import { inflateRawSync } from 'node:zlib';
import { writeZip } from '../src/server/zip';

/** The files of a ZIP package by name, read independently of the product's own reader. */
export async function entriesOf(zip: Buffer): Promise<Map<string, Buffer>> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('Not a ZIP package.');
  const count = zip.readUInt16LE(end + 10);
  const files = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    const method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32), local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}


/** An archive rebuilt with its files changed by `change`; checksums and sizes follow the new bytes. */
export async function rebuilt(zip: Buffer, change: (files: Map<string, Buffer>) => void): Promise<Buffer> {
  const files = await entriesOf(zip);
  change(files);
  return zipOf([...files]);
}
/** A package of the named files, in order. Names are not checked, so duplicate and unsafe ones can be built. */
export async function zipOf(files: [string, Buffer][]): Promise<Buffer> {
  return collect(writeZip(files.map(([name, bytes]) => ({ name, read: () => Promise.resolve(bytes) }))));
}
/** A copy of the package whose file list says something else about `name`: `flags`, `method`, `crc`, `compressed` or `size`. */
export function lying(zip: Buffer, name: string, field: 'flags' | 'method' | 'compressed' | 'size', value: number): Buffer {
  const copy = Buffer.from(zip);
  let at = copy.readUInt32LE(copy.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16);
  while (copy.readUInt32LE(at) === 0x02014b50) {
    const length = copy.readUInt16LE(at + 28);
    if (copy.toString('utf8', at + 46, at + 46 + length) === name) {
      if (field === 'flags') copy.writeUInt16LE(value, at + 8);
      else if (field === 'method') copy.writeUInt16LE(value, at + 10);
      else if (field === 'compressed') copy.writeUInt32LE(value, at + 20);
      else copy.writeUInt32LE(value, at + 24);
      return copy;
    }
    at += 46 + length + copy.readUInt16LE(at + 30) + copy.readUInt16LE(at + 32);
  }
  throw new Error(`${name} is not in the package.`);
}

/** Everything an archive stream sends, as one package. */
export async function collect(chunks: AsyncIterable<Buffer>): Promise<Buffer> {
  const all: Buffer[] = [];
  for await (const chunk of chunks) all.push(chunk);
  return Buffer.concat(all);
}
