import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { applyRequest, clone, createBoard, parseBoard, serializeBoard, type Board, type ChangeRequest } from '../domain/board.ts';

export async function writeAtomic(file: string, board: Board): Promise<void> {
  const temporary = join(file, '..', `.board-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx');
    await handle.writeFile(serializeBoard(board), 'utf8'); await handle.sync(); await handle.close(); handle = undefined;
    await rename(temporary, file);
  } catch (error) {
    await handle?.close().catch(() => {}); await unlink(temporary).catch(() => {}); throw error;
  }
}
export class ProjectStore {
  readonly project: string;
  readonly file: string;
  private current: Board;
  private chain: Promise<void> = Promise.resolve();
  private writer: (file: string, board: Board) => Promise<void>;
  private constructor(project: string, board: Board, writer = writeAtomic) {
    this.project = project; this.file = join(project, '.frames', 'board.json'); this.current = board; this.writer = writer;
  }
  static async open(project: string, writer = writeAtomic): Promise<ProjectStore> {
    const folder = join(project, '.frames'); await mkdir(folder, { recursive: true });
    const file = join(folder, 'board.json');
    let board: Board;
    try {
      board = parseBoard(await readFile(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Cannot open ${file}: ${(error as Error).message} Restore a valid board file and retry.`);
      board = createBoard(basename(project), { id: randomUUID(), name: 'Host', kind: 'human' });
      await writer(file, board);
    }
    return new ProjectStore(project, board, writer);
  }
  read(): Board { return clone(this.current); }
  get boardId(): string { return this.current.id; }
  get revision(): number { return this.current.revision; }
  idle(): Promise<void> { return this.chain; }
  change(request: ChangeRequest, participantId?: string): Promise<Board> {
    const operation = this.chain.then(async () => {
      const actorId = participantId ?? this.current.ownerId;
      let board = this.current;
      if (!Object.hasOwn(board.participants, actorId)) {
        const names = new Set(Object.values(board.participants).map(actor => actor.name));
        let number = Object.keys(board.participants).length;
        while (names.has(`Collaborator ${number}`)) number++;
        board = { ...board, participants: {
          ...board.participants, [actorId]: { id: actorId, name: `Collaborator ${number}`, kind: 'human' },
        } };
      }
      const next = applyRequest(board, request, actorId);
      if (next !== this.current) {
        try { await this.writer(this.file, next); }
        catch { throw new Error('Could not save .frames/board.json. Check folder permissions and available disk space, then retry.'); }
        this.current = next;
      }
      return this.read();
    });
    this.chain = operation.then(() => {}, () => {}); return operation;
  }
}
