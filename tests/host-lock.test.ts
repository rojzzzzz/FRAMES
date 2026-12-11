import { it, expect } from 'vitest';
import { constants } from 'node:fs';
import { mkdir, open, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireHostLock } from '../src/server/host-lock';
import { cleanup, project } from './helpers';

// Antivirus and file indexers can open a file without sharing delete access,
// which makes Windows refuse to replace it until they let go.
async function holdExclusively(file: string, ms: number) {
  const { UV_FS_O_EXLOCK } = constants as typeof constants & { UV_FS_O_EXLOCK: number };
  const handle = await open(file, constants.O_RDONLY | UV_FS_O_EXLOCK);
  return { released: delay(ms).finally(() => handle.close()) };
}

it.skipIf(process.platform !== 'win32')('publishes the ready lock while another program briefly holds it open', async () => {
  const folder = await project();
  const owned = await acquireHostLock(folder);
  if (owned.reused) throw new Error('expected to own the lock');
  try {
    const file = join(folder, '.frames', 'server.lock');
    const held = await holdExclusively(file, 800);
    await owned.ready('http://127.0.0.1:4321/');
    await held.released;
    expect(JSON.parse(await readFile(file, 'utf8')).url).toBe('http://127.0.0.1:4321/');
  } finally {
    await owned.release();
    await cleanup(folder);
  }
});

it.skipIf(process.platform !== 'win32')('says which file is stuck when another program keeps the lock open', async () => {
  const folder = await project();
  const owned = await acquireHostLock(folder);
  if (owned.reused) throw new Error('expected to own the lock');
  try {
    const file = join(folder, '.frames', 'server.lock');
    const held = await holdExclusively(file, 6000);
    await expect(owned.ready('http://127.0.0.1:4321/')).rejects.toThrow(/\.frames[\\/]server\.lock.*start FRAMES again/is);
    await held.released;
  } finally {
    await owned.release();
    await cleanup(folder);
  }
}, 15000);

it.skipIf(process.platform !== 'win32')('releases the lock while another program holds it open, so a failed start reports its own error', async () => {
  const folder = await project();
  const owned = await acquireHostLock(folder);
  if (owned.reused) throw new Error('expected to own the lock');
  try {
    const file = join(folder, '.frames', 'server.lock');
    const held = await holdExclusively(file, 800);
    await owned.release();
    await held.released;
    await expect(readFile(file)).rejects.toThrow(/ENOENT/);
  } finally {
    await cleanup(folder);
  }
});

// Windows can hold a just-published lock in System (PID 4), refusing to replace it for seconds.
// It strikes only a few percent of starts, so it takes many to show.
it.skipIf(process.platform !== 'win32')('publishes the ready lock right after acquiring it, start after start', async () => {
  let held = 0;
  for (let start = 0; start < 150; start++) {
    const folder = await project();
    const owned = await acquireHostLock(folder);
    if (owned.reused) throw new Error('expected to own the lock');
    try {
      const started = performance.now();
      await owned.ready('http://127.0.0.1:4321/');
      if (performance.now() - started > 200) held++;
    } finally {
      await owned.release();
      await cleanup(folder);
    }
  }
  // Room for an unrelated stall or two on a busy PC.
  expect(held).toBeLessThanOrEqual(2);
}, 120000);

it('starts when a crash left server.lock truncated', async () => {
  const folder = await project();
  try {
    const file = join(folder, '.frames', 'server.lock');
    await mkdir(join(folder, '.frames'), { recursive: true });
    await writeFile(file, '{"pid":12');
    const old = new Date(Date.now() - 60_000);
    await utimes(file, old, old);
    const owned = await acquireHostLock(folder);
    expect(owned.reused).toBe(false);
    if (!owned.reused) await owned.release();
  } finally {
    await cleanup(folder);
  }
});

it('waits for a launcher that is still writing server.lock', async () => {
  const folder = await project();
  try {
    const file = join(folder, '.frames', 'server.lock');
    await mkdir(join(folder, '.frames'), { recursive: true });
    await writeFile(file, '{"pid":12');
    const acquiring = acquireHostLock(folder, { processStartedAt: async () => 0 });
    await delay(300);
    await writeFile(file, JSON.stringify({ pid: process.pid, instanceId: 'older-launcher' }));
    await expect(acquiring).rejects.toThrow(/already has a FRAMES host starting/);
  } finally {
    await cleanup(folder);
  }
}, 15000);

async function legacyLock(folder: string) {
  await mkdir(join(folder, '.frames'), { recursive: true });
  const file = join(folder, '.frames', 'server.lock');
  await writeFile(file, JSON.stringify({ pid: process.pid, instanceId: crypto.randomUUID() }));
  const written = new Date(Date.now() - 60_000);
  await utimes(file, written, written);
  return written.getTime();
}

it('takes over a legacy lock whose PID now belongs to a process that started after the lock was written', async () => {
  const folder = await project();
  const written = await legacyLock(folder);
  const owned = await acquireHostLock(folder, { processStartedAt: async () => written + 1000 });
  try {
    expect(owned.reused).toBe(false);
  } finally {
    if (!owned.reused) await owned.release();
    await cleanup(folder);
  }
});

it.each([-1000, 0])('keeps a legacy host lock when its process started %i ms relative to the lock', async offset => {
  const folder = await project();
  const written = await legacyLock(folder);
  const file = join(folder, '.frames', 'server.lock');
  const original = await readFile(file, 'utf8');
  try {
    await expect(acquireHostLock(folder, { processStartedAt: async () => written + offset }))
      .rejects.toThrow('This project already has a FRAMES host starting or running.');
    expect(await readFile(file, 'utf8')).toBe(original);
  } finally {
    await cleanup(folder);
  }
});

it('explains when an older host cannot be distinguished from a reused PID and preserves its lock', async () => {
  const folder = await project();
  await legacyLock(folder);
  const file = join(folder, '.frames', 'server.lock');
  const original = await readFile(file, 'utf8');
  try {
    await expect(acquireHostLock(folder, {
      processStartedAt: async () => undefined,
    })).rejects.toThrow(`Windows could not read when process ${process.pid} started, so FRAMES cannot tell whether an older host is still running. Close the older host and start FRAMES again.`);
    expect(await readFile(file, 'utf8')).toBe(original);
  } finally {
    await cleanup(folder);
  }
});
