import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';

/** The messages one collaborator marked for themselves. Host state beside the board, never part of it. */
type Mark = 'cleared-messages' | 'read-mentions';
type Scope = { project: string; boardId: string; participantId: string; mark: Mark };
const markFile = ({ project, boardId, participantId, mark }: Scope) =>
  join(project, '.frames', mark, createHash('sha256').update(JSON.stringify([boardId, participantId])).digest('hex') + '.json');

export async function readMarks(scope: Scope): Promise<string[]> {
  return readFile(markFile(scope), 'utf8').then(text => JSON.parse(text) as string[]).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
}

const pending = new Map<string, Promise<unknown>>();
/** Adds to the marked messages, one write at a time so two tabs can't drop each other's. */
export function addMarks(scope: Scope, ids: string[]): Promise<string[]> {
  const file = markFile(scope);
  const next = (pending.get(file)?.catch(() => { /* The previous write reported its own error to its caller; this chain only orders writes. */ }) ?? Promise.resolve()).then(async () => {
    const marked = [...new Set([...await readMarks(scope), ...ids])];
    await mkdir(dirname(file), { recursive: true });
    await writeFileAtomic(file, JSON.stringify(marked));
    return marked;
  });
  pending.set(file, next);
  return next;
}
