import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { replaceFile } from './replace-file.ts';
import { HostLog } from './host-log.ts';

type Lock = { pid: number; instanceId: string; url?: string; guarded?: true };
type HostLock =
  | { reused: true; url: string }
  | { reused: false; instanceId: string; ready: (url: string) => Promise<void>; release: () => Promise<void> };

const run = promisify(execFile);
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

/** Windows did not say in time when a process started, so its host cannot be judged running or gone. */
export class ProcessStartTimeout extends Error {
  constructor(pid: number, limitMs: number) {
    super(`Windows did not say when process ${pid} started within ${limitMs / 1000} seconds, so FRAMES cannot tell whether an older host is still running. Start FRAMES again.`);
    this.name = 'ProcessStartTimeout';
  }
}

const START_TIME_LIMIT_MS = 10_000;

/** Milliseconds since the epoch at which the process started, or undefined when it cannot be told. */
async function windowsProcessStartedAt(pid: number) {
  if (process.platform !== 'win32') return;
  const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const { stdout } = await run(powershell, [
      '-NoProfile', '-NonInteractive', '-Command',
      `([DateTimeOffset](Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`,
    ], { windowsHide: true, timeout: START_TIME_LIMIT_MS });
    return /^\d+$/.test(stdout.trim()) ? Number(stdout) : undefined;
  } catch (error) {
    if ((error as { killed?: boolean }).killed) throw new ProcessStartTimeout(pid, START_TIME_LIMIT_MS);
  }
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
  return startedAt !== undefined && startedAt > lockWrittenAt;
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
    throw new Error(`${(error as Error).message} Start FRAMES again.`, { cause: error });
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

  do {
    const guard = tryGuard(guardFile);
    let owned = false;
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
    } finally {
      if (!owned) guard?.close();
    }
    await delay(100);
  } while (performance.now() < deadline);
  throw new Error('This project already has a FRAMES host starting or running. Retry shortly. If no host is running, remove .frames/server.lock and start again.');
}
