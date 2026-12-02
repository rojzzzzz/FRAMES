import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { applyRequest, assetPath, ASSET_TYPES, ASSET_TYPES_MESSAGE, BoardError, clone, createBoard, HTML_TYPE, isDocumentType, matchingAsset, MAX_ASSET_BYTES, parseBoard, portableName, serializeBoard, type Actor, type Board, type ChangeRequest, type HistoryEntry, type NewAsset } from '../domain/board.ts';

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
  get ownerId(): string { return this.current.ownerId; }
  get revision(): number { return this.current.revision; }
  /** Stores original image or document bytes by content hash. The board references them only after an `asset` command. */
  async addAsset(bytes: Buffer, mediaType: string, name: string): Promise<NewAsset> {
    if (!Object.hasOwn(ASSET_TYPES, mediaType)) throw new BoardError(ASSET_TYPES_MESSAGE, 415);
    if (bytes.length === 0 && !isDocumentType(mediaType)) throw new BoardError('The file is empty.');
    if (bytes.length > MAX_ASSET_BYTES) throw new BoardError('Files can be up to 25 MB.', 413);
    const asset: NewAsset = { id: createHash('sha256').update(bytes).digest('hex'), mediaType, size: bytes.length, name: portableName(name).slice(0, 255) };
    matchingAsset(this.current.assets, asset);
    const file = this.assetFile(asset);
    if (!(await stat(file).then(s => s.size === bytes.length, () => false))) {
      await mkdir(join(file, '..'), { recursive: true });
      const temporary = join(file, '..', `.asset-${randomUUID()}.tmp`);
      try {
        const handle = await open(temporary, 'wx');
        try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
        await rename(temporary, file);
      } catch (error) { await unlink(temporary).catch(() => {}); throw error; }
    }
    return asset;
  }
  /** The file holding a registered asset, or undefined when the board does not reference it. */
  registeredAsset(assetId: string) {
    const asset = this.current.assets[assetId];
    return asset && { file: join(this.project, '.frames', asset.path), mediaType: asset.mediaType, name: asset.name };
  }
  htmlCardAsset(objectId: string, incarnation: string, assetId: string) {
    const card = this.current.objects.find(object => object.id === objectId);
    if (card?.type !== 'document' || String(card.incarnation) !== incarnation || card.content.assetId !== assetId) return undefined;
    const asset = this.registeredAsset(assetId);
    if (asset?.mediaType === HTML_TYPE) return { file: asset.file, incarnation: card.incarnation };
  }
  private assetFile(asset: Pick<NewAsset, 'id' | 'mediaType'>) { return join(this.project, '.frames', assetPath(asset)); }
  private async verifyAssets(request: ChangeRequest) {
    for (const command of Array.isArray(request?.commands) ? request.commands : []) {
      if (command?.type !== 'asset' || Object.hasOwn(this.current.assets, command.asset?.id) || !Object.hasOwn(ASSET_TYPES, command.asset?.mediaType) || typeof command.asset?.id !== 'string') continue;
      const bytes = await readFile(this.assetFile(command.asset)).catch(() => undefined);
      if (!bytes || bytes.length !== command.asset.size || createHash('sha256').update(bytes).digest('hex') !== command.asset.id) throw new BoardError('The file is missing on the host. Add the file again.');
    }
  }
  idle(): Promise<void> { return this.chain; }
  /** Applies a change as `participantId`. A participant new to the board joins with `profile`, or as the next "Collaborator N". */
  change(request: ChangeRequest, participantId?: string, profile?: Pick<Actor, 'name' | 'kind'>): Promise<Board> {
    return this.serialize(() => this.commit(request, participantId, profile));
  }

  /** Prepare and save an agent write under the same lock as browser saves. */
  changeAgent<T>(participantId: string, prepare: (board: Board) => Promise<{
    result: T;
    request?: ChangeRequest;
    profile?: Pick<Actor, 'name' | 'kind'>;
    receipt?: HistoryEntry['agentReceipt'];
  }>): Promise<T> {
    return this.serialize(async () => {
      const { result, request, profile, receipt } = await prepare(this.read());
      if (request) await this.commit(request, participantId, profile, receipt);
      return result;
    });
  }

  private serialize<T>(run: () => Promise<T>): Promise<T> {
    const operation = this.chain.then(run);
    this.chain = operation.then(() => {}, () => {});
    return operation;
  }

  private async commit(request: ChangeRequest, participantId?: string, profile?: Pick<Actor, 'name' | 'kind'>, receipt?: HistoryEntry['agentReceipt']): Promise<Board> {
    await this.verifyAssets(request);
    const actorId = participantId ?? this.current.ownerId;
    let board = this.current;
    if (!Object.hasOwn(board.participants, actorId)) {
      const names = new Set(Object.values(board.participants).map(actor => actor.name.toLocaleLowerCase()));
      let number = Object.keys(board.participants).length;
      while (names.has(`collaborator ${number}`)) number++;
      board = { ...board, participants: {
        ...board.participants, [actorId]: profile ? { id: actorId, ...profile } : { id: actorId, name: `Collaborator ${number}`, kind: 'human' },
      } };
    }
    const next = applyRequest(board, request, actorId);
    if (next !== this.current) {
      if (receipt) next.history.at(-1)!.agentReceipt = receipt;
      try { await this.writer(this.file, next); }
      catch { throw new Error('Could not save .frames/board.json. Check folder permissions and available disk space, then retry.'); }
      this.current = next;
    }
    return this.read();
  }
}
