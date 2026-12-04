import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';

/** The messages one collaborator cleared from their own view. Host state beside the board, never part of it. */
type Scope = { project: string; boardId: string; participantId: string };
const clearedFile = ({ project, boardId, participantId }: Scope) =>
  join(project, '.frames', 'cleared-messages', createHash('sha256').update(JSON.stringify([boardId, participantId])).digest('hex') + '.json');

export async function readCleared(scope: Scope): Promise<string[]> {
  return readFile(clearedFile(scope), 'utf8').then(text => JSON.parse(text) as string[]).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
}

const pending = new Map<string, Promise<unknown>>();
/** Adds to the cleared messages, one write at a time so two tabs can't drop each other's. */
export function addCleared(scope: Scope, ids: string[]): Promise<string[]> {
  const file = clearedFile(scope);
  const next = (pending.get(file)?.catch(() => {}) ?? Promise.resolve()).then(async () => {
    const cleared = [...new Set([...await readCleared(scope), ...ids])];
    await mkdir(dirname(file), { recursive: true });
    await writeFileAtomic(file, JSON.stringify(cleared));
    return cleared;
  });
  pending.set(file, next);
  return next;
}
