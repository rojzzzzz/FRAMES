import { open, rename, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { HostError } from './host-log.ts';

// Antivirus scans and file indexers can keep a fresh file open for a second or more.
const replaceTimeoutMs = 3000;

/** Whether Windows refused a file because another program has it open, which passes once that program lets go. */
export const heldByAnotherProgram = (error: unknown) =>
  process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '');

/** Renames `source` over `target`, waiting while another Windows program briefly holds `target` open. */
export async function replaceFile(source: string, target: string): Promise<void> {
  const deadline = performance.now() + replaceTimeoutMs;
  for (let wait = 25; ; wait = Math.min(wait * 2, 250)) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      if (!heldByAnotherProgram(error)) throw error;
      if (performance.now() >= deadline) {
        throw new HostError(`Could not update ${basename(target)} because another program kept it open.`, { cause: error });
      }
      await delay(wait);
    }
  }
}

/** Writes and flushes `data` to a unique temporary file beside `target`, then replaces `target` with it. */
export async function writeFileAtomic(target: string, data: string | Buffer | Buffer[]): Promise<void> {
  const temporary = join(target, '..', `.${basename(target)}-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx');
    await handle.writeFile(data); await handle.sync(); await handle.close(); handle = undefined;
    await replaceFile(temporary, target);
  } catch (error) {
    await handle?.close().catch(() => { /* Best-effort cleanup; the original error is rethrown below. */ }); await unlink(temporary).catch(() => { /* Best-effort cleanup; the original error is rethrown below. */ }); throw error;
  }
}
