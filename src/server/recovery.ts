import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostLog } from './host-log.ts';

/** The name of a half-written file: `writeFileAtomic` and the other durable writers put a random ID and `.tmp` after the name they replace. */
const interruptedWrite = /^(?:\..+-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

/**
 * Removes what writes cut short left under `.frames`. A write only reaches its real file by renaming a finished temporary file over it,
 * so these files were never part of the board, an asset or a record. Call it once the host owns the project, when no write can be running.
 * Returns the project-relative paths removed.
 */
export async function removeInterruptedWrites(project: string, log?: HostLog): Promise<string[]> {
  const removed: string[] = [];
  async function walk(folder: string, relative: string) {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path, `${relative}/${entry.name}`);
      else if (entry.isFile() && interruptedWrite.test(entry.name)) {
        try { await unlink(path); removed.push(`${relative}/${entry.name}`); }
        catch (error) { log?.error('removing a half-written file', error); }
      }
    }
  }
  await walk(join(project, '.frames'), '.frames');
  return removed;
}
