import { randomUUID } from 'node:crypto';
import { mkdir, open, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { heldByAnotherProgram, replaceFile } from './replace-file.ts';
import { HostLog } from './host-log.ts';
import { windowsProcessStartedAt } from './windows-process.ts';

type Lock = { pid: number; instanceId: string; url?: string; guarded?: true };
type HostLock =
  | { reused: true; url: string }
  | { reused: false; instanceId: string; ready: (url: string) => Promise<void>; release: () => Promise<void> };

// A busy PC can leave a running host seconds behind; giving up sooner reports no host, or waits out the launcher for nothing.
// A closed port refuses the connection well inside this.
export const ANSWER_WITHIN_MS = 5_000;
// Launchers write the lock in one call, so one left unreadable this long was cut short by a crash.
const ABANDONED_AFTER_MS = 2000;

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

async function abandoned(file: string) {
  try {
    return Date.now() - (await stat(file)).mtimeMs > ABANDONED_AFTER_MS;
  } catch {
    return false;
  }
}

async function liveHost(lock: Lock) {
  if (typeof lock.url !== 'string') return;
  try {
    const url = new URL(lock.url);
    if (url.origin !== `http://127.0.0.1:${url.port}` || !url.port || url.href !== url.origin + '/') return;
    const response = await fetch(new URL('api/host', url), { signal: AbortSignal.timeout(ANSWER_WITHIN_MS), redirect: 'error' });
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

type HostLockOptions = { processStartedAt?: (pid: number) => Promise<number | undefined>; log?: HostLog };

async function legacyProcessEnded(pid: number, lockWrittenAt: number, processStartedAt: NonNullable<HostLockOptions['processStartedAt']>) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
  // A legacy host must have started by the time it wrote the lock.
  const startedAt = await processStartedAt(pid);
  if (startedAt === undefined) {
    throw new Error(`Windows could not read when process ${pid} started, so FRAMES cannot tell whether an older host is still running. Close the older host and start FRAMES again.`);
  }
  return startedAt > lockWrittenAt;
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

async function publishReadyLock(pending: string, file: string, lock: Lock) {
  await writeFile(pending, JSON.stringify(lock));
  try {
    await replaceFile(pending, file);
  } catch (error) {
    await unlink(pending).catch(() => { /* Best-effort cleanup; the original error is rethrown below. */ });
    throw new Error(`${(error as Error).message} The file is ${file}. Start FRAMES again.`, { cause: error });
  }
}

export async function acquireHostLock(project: string, options: HostLockOptions = {}): Promise<HostLock> {
  const { log = new HostLog() } = options;
  try {
    const owned = await takeHostLock(project, options);
    if (owned.reused) return owned;
    return { ...owned, ready: url => owned.ready(url).catch((error: unknown) => { log.error('publishing the host lock', error); throw error; }),
      release: () => owned.release().catch((error: unknown) => { log.error('releasing the host lock', error); throw error; }) };
  } catch (error) {
    log.error('taking the host lock', error);
    throw error;
  }
}

async function takeHostLock(project: string, { processStartedAt = windowsProcessStartedAt }: HostLockOptions): Promise<HostLock> {
  const folder = join(project, '.frames');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'server.lock');
  const guardFile = join(folder, 'server.guard');
  const pending = join(folder, 'server.lock.pending');
  const lock: Lock = { pid: process.pid, instanceId: randomUUID(), guarded: true };
  const deadline = performance.now() + 5000;
  let refused: unknown;

  do {
    const guard = tryGuard(guardFile);
    let owned = false;
    refused = undefined;
    try {
      const existing = await readLock(file);
      if (guard && existing === undefined && await abandoned(file)) {
        await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
        continue;
      }
      if (!guard || (existing && !existing.lock.guarded)) {
        const host = existing && await liveHost(existing.lock);
        if (host) return { reused: true, url: host.url };
      }
      if (guard && existing !== undefined &&
          (!existing || existing.lock.guarded || await legacyProcessEnded(existing.lock.pid, existing.mtimeMs, processStartedAt))) {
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
          // Not through a hard link: Windows can then refuse to replace the lock for seconds.
          // Launchers that read it half-written wait, as they do for any unreadable lock.
          await writeFile(file, JSON.stringify(lock), { flag: 'wx' });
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
    } catch (error) {
      // The lock of a stopped host, just deleted or about to be, can be held a moment by antivirus or another launcher.
      if (!heldByAnotherProgram(error)) throw error;
      refused = error;
    } finally {
      if (!owned) guard?.close();
    }
    await delay(100);
  } while (performance.now() < deadline);
  throw refused ?? new Error('This project already has a FRAMES host starting or running. Retry shortly. If no host is running, remove .frames/server.lock and start again.');
}
