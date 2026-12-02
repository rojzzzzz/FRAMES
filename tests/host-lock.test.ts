import { it, expect } from 'vitest';
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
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
