import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

type Lock = { pid: number; instanceId: string; url?: string; guarded?: true };
type HostLock =
  | { reused: true; url: string }
  | { reused: false; instanceId: string; ready: (url: string) => Promise<void>; release: () => Promise<void> };

const run = promisify(execFile);
// Antivirus scans and file indexers can keep a fresh file open for a second or more.
const replaceTimeoutMs = 3000;

async function readLock(file: string) {
  try {
    const handle = await open(file, 'r');
    try {
      const source = await handle.readFile('utf8');
      const { mtimeMs } = await handle.stat();
      const lock = JSON.parse(source) as Lock | null;
      if (lock && Number.isSafeInteger(lock.pid) && lock.pid > 0 && typeof lock.instanceId === 'string') {
        return { lock, mtimeMs, source };
      }
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    if (!(error instanceof SyntaxError)) throw error;
  }
  // An older launcher might still be writing its lock.
  return undefined;
}

async function liveHost(lock: Lock) {
  if (typeof lock.url !== 'string') return;
  try {
    const url = new URL(lock.url);
    if (url.origin !== `http://127.0.0.1:${url.port}` || !url.port || url.href !== url.origin + '/') return;
    const response = await fetch(new URL('api/host', url), { signal: AbortSignal.timeout(400), redirect: 'error' });
    const host = await response.json() as { app?: unknown; instanceId?: unknown; boardId?: unknown } | null;
    if (response.ok && host?.app === 'frames' && host.instanceId === lock.instanceId) {
      return { url: url.href, instanceId: lock.instanceId, boardId: host.boardId };
    }
  } catch { /* The host may still be starting. */ }
}

/** Finds this project's running host without acquiring or changing its lock. */
export async function findRunningHost(project: string) {
  const entry = await readLock(join(project, '.frames', 'server.lock')).catch(() => undefined);
  if (entry) return liveHost(entry.lock);
}

async function legacyProcessEnded(pid: number, lockWrittenAt: number) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
  if (process.platform !== 'win32') return false;
  try {
    const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const { stdout } = await run(powershell, [
      '-NoProfile', '-NonInteractive', '-Command',
      `([DateTimeOffset](Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`,
    ], { windowsHide: true, timeout: 2000 });
    // A legacy host must have started by the time it wrote the lock.
    return /^\d+$/.test(stdout.trim()) && Number(stdout) > lockWrittenAt;
  } catch {
    return false;
  }
}

function tryGuard(file: string) {
  const guard = new DatabaseSync(file);
  try {
    // SQLite holds an OS-backed write lock until close or process termination.
    guard.exec('BEGIN IMMEDIATE');
    return guard;
  } catch (error) {
    guard.close();
    if ((error as { errcode?: number }).errcode !== 5) throw error; // SQLITE_BUSY
  }
}

async function publishStartingLock(pending: string, file: string, source: string) {
  await writeFile(pending, source);
  try {
    await link(pending, file);
  } catch (error) {
    // Some Windows volumes do not support hard links.
    if (!['ENOTSUP', 'ENOSYS', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    await writeFile(file, source, { flag: 'wx' });
  } finally {
    await unlink(pending);
  }
}

async function publishReadyLock(pending: string, file: string, lock: Lock) {
  await writeFile(pending, JSON.stringify(lock));
  const deadline = performance.now() + replaceTimeoutMs;
  for (let wait = 25; ; wait = Math.min(wait * 2, 250)) {
    try {
      await rename(pending, file);
      return;
    } catch (error) {
      // Windows refuses to replace a file another program has open.
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error;
      if (performance.now() >= deadline) {
        await unlink(pending).catch(() => {});
        throw new Error(`Could not update ${file} because another program kept it open. Start FRAMES again.`, { cause: error });
      }
      await delay(wait);
    }
  }
}

export async function acquireHostLock(project: string): Promise<HostLock> {
  const folder = join(project, '.frames');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'server.lock');
  const guardFile = join(folder, 'server.guard');
  const pending = join(folder, 'server.lock.pending');
  const lock: Lock = { pid: process.pid, instanceId: randomUUID(), guarded: true };
  const deadline = performance.now() + 5000;

  do {
    const guard = tryGuard(guardFile);
    let owned = false;
    try {
      const existing = await readLock(file);
      if (!guard || (existing && !existing.lock.guarded)) {
        const host = existing && await liveHost(existing.lock);
        if (host) return { reused: true, url: host.url };
      }
      if (guard && existing !== undefined &&
          (!existing || existing.lock.guarded || await legacyProcessEnded(existing.lock.pid, existing.mtimeMs))) {
        // Keep the legacy exclusive-create protocol for older launchers.
        if (existing) {
          const current = await readLock(file);
          if (current?.source !== existing.source || current.mtimeMs !== existing.mtimeMs) continue;
          try {
            await unlink(file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            continue;
          }
        }
        try {
          await publishStartingLock(pending, file, JSON.stringify(lock));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          continue;
        }
        owned = true;
        return {
          reused: false,
          instanceId: lock.instanceId,
          ready: url => publishReadyLock(pending, file, { ...lock, url }),
          release: async () => {
            try {
              await unlink(file);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            } finally {
              guard.close();
            }
          },
        };
      }
    } finally {
      if (!owned) guard?.close();
    }
    await delay(100);
  } while (performance.now() < deadline);
  throw new Error('This project already has a FRAMES host starting or running. Retry shortly. If no host is running, remove .frames/server.lock and start again.');
}
