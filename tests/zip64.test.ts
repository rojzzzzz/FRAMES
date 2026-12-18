import { describe, expect, it } from 'vitest';
import { bufferSource, listZip, readZipEntry, writeZip, type ZipLimits } from '../src/server/zip';
import { collect } from './archive-helpers';
import { craftZip, describeZip, extra64 } from './zip64-helpers';

const bytes = (length: number, seed: number) => Buffer.from(Array.from({ length }, (_, index) => (index * 31 + seed) & 255));
const limits: ZipLimits = { maxEntries: 100, maxBytes: () => 1000, maxTotal: 10_000, refuse: () => undefined };
const unpack = async (zip: Buffer, using: ZipLimits = limits) => {
  const source = bufferSource(zip), listed = await listZip(source, using);
  return new Map(await Promise.all(listed.map(async entry => [entry.name, await readZipEntry(source, entry)] as const)));
};
const sameFiles = (files: Map<string, Buffer>, expected: Record<string, Buffer>) => expect([...files].map(([name, data]) => [name, data.toString('hex')])).toEqual(Object.entries(expected).map(([name, data]) => [name, data.toString('hex')]));

describe('a package that fits in plain ZIP', () => {
  it('is written without any ZIP64 field', async () => {
    const zip = await collect(writeZip([{ name: 'a.txt', read: () => Promise.resolve(bytes(50, 1)), store: true }, { name: 'b.txt', read: () => Promise.resolve(bytes(70, 2)), store: true }]));

    const { endFields, record, entries } = describeZip(zip);
    expect(record).toBeUndefined();
    expect(endFields).toEqual({ count: 2, directorySize: 102, directoryAt: 190 });
    expect(entries.map(entry => [entry.version, entry.extra.length, entry.localExtra.length])).toEqual([[20, 0, 0], [20, 0, 0]]);
    expect(zip.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(false);
  });
});

describe('a package written past a 32-bit limit', () => {
  const files = { 'a.txt': bytes(50, 1), 'b.bin': bytes(150, 2), 'c.txt': bytes(10, 3) };
  const write = (zip64: { value?: number; entries?: number }) => collect(writeZip(Object.entries(files).map(([name, data]) => ({ name, read: () => Promise.resolve(data), store: true })), { zip64 }));

  it('holds sizes and offsets in 64 bits only where the 32-bit field is too small, and is read back', async () => {
    const zip = await write({ value: 100 });

    const { endFields, record, entries } = describeZip(zip);
    expect(endFields).toEqual({ count: 3, directorySize: 0xffffffff, directoryAt: 0xffffffff });
    expect(record).toEqual({ count: 3, directorySize: 185, directoryAt: 335 });
    expect(entries.map(entry => [entry.name, entry.version, entry.size, entry.compressed, entry.offset, entry.extra.toString('hex')])).toEqual([
      ['a.txt', 20, 50, 50, 0, ''],
      ['b.bin', 45, 0xffffffff, 0xffffffff, 85, extra64(150, 150).toString('hex')],
      ['c.txt', 45, 10, 10, 0xffffffff, extra64(290).toString('hex')],
    ]);
    expect(entries[1]!.localVersion).toBe(45);
    expect(entries[1]!.localExtra.toString('hex')).toBe(extra64(150, 150).toString('hex'));
    sameFiles(await unpack(zip, { ...limits, maxBytes: () => 200 }), files);
  });

  it('holds the entry count in 64 bits when it reaches the 16-bit limit', async () => {
    const zip = await write({ entries: 3 });

    const { endFields, record, entries } = describeZip(zip);
    expect(endFields).toEqual({ count: 0xffff, directorySize: 153, directoryAt: 315 });
    expect(record?.count).toBe(3);
    expect(entries.map(entry => entry.extra.length)).toEqual([0, 0, 0]);
    sameFiles(await unpack(zip), files);
  });

  it('is still a plain package one below both limits', async () => {
    const zip = await write({ value: 1000, entries: 4 });

    expect(describeZip(zip).record).toBeUndefined();
    sameFiles(await unpack(zip), files);
  });
});

describe('a hand-built ZIP64 package', () => {
  const one = bytes(40, 5), two = bytes(60, 6);

  it('is read where the end record, sizes and offsets are all in 64 bits', async () => {
    const zip = craftZip([
      { name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 40) },
      { name: 'two.txt', data: two, offset: 0xffffffff, extra: extra64(77) },
    ]);

    sameFiles(await unpack(zip), { 'one.txt': one, 'two.txt': two });
  });

  it('is read where only the file count is in 64 bits', async () => {
    const zip = craftZip([{ name: 'one.txt', data: one }, { name: 'two.txt', data: two }], { directorySize: 106, directoryAt: 174 });

    expect(describeZip(zip).endFields).toEqual({ count: 0xffff, directorySize: 106, directoryAt: 174 });
    sameFiles(await unpack(zip), { 'one.txt': one, 'two.txt': two });
  });

  it('is read where the 64-bit value is smaller than 32 bits would hold', async () => {
    sameFiles(await unpack(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 40) }])), { 'one.txt': one });
  });
});

describe('a ZIP64 package that cannot be trusted', () => {
  const one = bytes(40, 5), two = bytes(60, 6);
  const pair = [{ name: 'one.txt', data: one }, { name: 'two.txt', data: two }];
  const refused = async (zip: Buffer, message: string, using: ZipLimits = limits) => { await expect(unpack(zip, using)).rejects.toThrow(message); };

  it('refuses end records that are missing, misplaced or inconsistent', async () => {
    await refused(craftZip(pair, { locator: false }), 'This file is not a FRAMES archive: its ZIP64 end record is missing.');
    await refused(craftZip(pair, { locator: { signature: 0x12345678 } }), 'This file is not a FRAMES archive: its ZIP64 end record is missing.');
    await refused(craftZip(pair, { locator: { recordAt: 1_000_000 } }), 'This file is not a FRAMES archive: its ZIP64 end record is damaged.');
    await refused(craftZip(pair, { locator: { recordAt: 10 } }), 'This file is not a FRAMES archive: its ZIP64 end record is damaged.');
    await refused(craftZip(pair, { record: { signature: 0x01020304 } }), 'This file is not a FRAMES archive: its ZIP64 end record is damaged.');
    await refused(craftZip(pair, { record: { size: 100_000 } }), 'This file is not a FRAMES archive: its ZIP64 end record is damaged.');
    await refused(craftZip(pair, { record: { size: 20 } }), 'This file is not a FRAMES archive: its ZIP64 end record is damaged.');
    await refused(craftZip(pair, { record: { directoryAt: 2 ** 63 } }), 'This file is not a FRAMES archive: its file list is damaged.');
  });

  it('refuses end records that disagree with each other or describe a split package', async () => {
    await refused(craftZip(pair, { count: 1 }), 'This file is not a FRAMES archive: its ZIP64 end record does not match its file list.');
    await refused(craftZip(pair, { directorySize: 5 }), 'This file is not a FRAMES archive: its ZIP64 end record does not match its file list.');
    await refused(craftZip(pair, { directoryAt: 3 }), 'This file is not a FRAMES archive: its ZIP64 end record does not match its file list.');
    await refused(craftZip(pair, { record: { countOnDisk: 1 } }), 'This file is not a FRAMES archive: it is split across several files.');
    await refused(craftZip(pair, { record: { disk: 1 } }), 'This file is not a FRAMES archive: it is split across several files.');
    await refused(craftZip(pair, { locator: { disks: 2 } }), 'This file is not a FRAMES archive: it is split across several files.');
  });

  it('refuses a huge declared file count or file list before reading them', async () => {
    await refused(craftZip(pair, { record: { count: 2 ** 40, countOnDisk: 2 ** 40 } }), 'This file is not a FRAMES archive: it holds 1099511627776 files, more than a board can.');
    await refused(craftZip(pair, { record: { count: 2 ** 60, countOnDisk: 2 ** 60 } }), 'This file is not a FRAMES archive: its file list is damaged.');
    await refused(craftZip(pair, { record: { directorySize: 2 ** 40 } }), 'This file is not a FRAMES archive: its file list is damaged.');
    await refused(craftZip(pair, { record: { directoryAt: 2 ** 40 } }), 'This file is not a FRAMES archive: its file list is damaged.');
  });

  it('refuses ZIP64 fields that are not exactly the ones the 32-bit fields call for', async () => {
    const damagedExtra = 'This file is not a FRAMES archive: its ZIP64 extra field is damaged.';
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, extra: extra64(40, 40) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 40, 0) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, extra: extra64(40, 40) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: Buffer.concat([extra64(40, 40), extra64(40, 40)]) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 40).subarray(0, 14) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: Buffer.concat([Buffer.from([7, 0, 200, 0, 1]), extra64(40, 40)]) }]), damagedExtra);
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(2 ** 60, 2 ** 60) }]), damagedExtra);
  });

  it('refuses sizes and offsets in 64 bits that no file or package could hold', async () => {
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(5_000_000_000, 5_000_000_000) }]), 'one.txt is larger than a FRAMES archive may hold. Nothing was imported.');
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 39) }]), 'one.txt has inconsistent sizes. Nothing was imported.');
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(40, 40) }, { name: 'two.txt', data: two }]), 'The archive holds more than FRAMES can import. Nothing was imported.', { ...limits, maxTotal: 99 });
    await refused(craftZip([{ name: 'one.txt', data: one, offset: 0xffffffff, extra: extra64(6_000_000_000) }]), 'This file is not a FRAMES archive: a file is missing from it.');
    await refused(craftZip([{ name: 'one.txt', data: one, offset: 0xffffffff, extra: extra64(2 ** 60) }]), 'This file is not a FRAMES archive: its ZIP64 extra field is damaged.');
  });

  it('refuses files that overlap or run past the file list', async () => {
    const overlap = craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(120, 120) }, { name: 'two.txt', data: two }]);
    await refused(overlap, 'This file is not a FRAMES archive: its files overlap or run past the end.');
    await refused(craftZip([{ name: 'one.txt', data: one, size: 0xffffffff, compressed: 0xffffffff, extra: extra64(60, 60) }]), 'This file is not a FRAMES archive: its files overlap or run past the end.');
  });
});
