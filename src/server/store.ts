import { mkdir, readFile } from 'node:fs/promises';
import { BoardBytes } from './board-bytes.ts';
import { writeFileAtomic } from './replace-file.ts';
import { addMarks, readMarks } from './message-marks.ts';
import { copyAppStorage } from './html-app.ts';
import { SharedStates } from './shared-state.ts';
import { BoardEffects } from './board-effects.ts';
import { Members } from './members.ts';
import { News } from './news.ts';
import { JoinUploads } from './join-uploads.ts';
import { basename, join } from 'node:path';
import { isRecord as record } from '../domain/validation.ts';
import { createHash, randomUUID } from 'node:crypto';
import { HostError, HostLog } from './host-log.ts';
import { adoptBrowser } from '../domain/host-identity.ts';
import { admit } from '../domain/participants.ts';
import { freeIcon } from '../domain/participant-icons.ts';
import { withIcons } from '../domain/participant-icons.ts';
import { applyRequestWithResult, type ChangeResult, type CreatedMessage, assetPath, ASSET_TYPES, ASSET_TYPES_MESSAGE, BoardError, clone, createBoard, freezeBoard, HTML_TYPE, isDocumentType, matchingAsset, MAX_ASSET_BYTES, parseBoard, portableName, type Actor, type AgentChange, type Board, type ChangeRequest, type NewAsset } from '../domain/board.ts';

/** Replaces `file` with `board`. `bytes` keeps what one save can reuse from the one before. */
export async function writeAtomic(file: string, board: Board, bytes = new BoardBytes()): Promise<void> {
  await writeFileAtomic(file, bytes.of(board));
}
/** Writes one project's board, save after save. */
const boardWriter = () => { const bytes = new BoardBytes(); return (file: string, board: Board) => writeAtomic(file, board, bytes); };
/** Runs once a change is accepted and before it is saved, with the board it makes and the messages it adds. A replayed change adds nothing and runs nothing. */
export type BeforeSave = (next: Board, messages: readonly CreatedMessage[]) => Promise<void>;
/** Whether `bytes` is the file `asset` names. */
const matches = (bytes: Buffer | undefined, asset: NewAsset): bytes is Buffer =>
  bytes?.length === asset.size && createHash('sha256').update(bytes).digest('hex') === asset.id;
/** Whether the change from `before` to `after` took an object off the board, as its history entry records. */
const removesCard = (before: Board, after: Board) =>
  after.revision > before.revision && after.history.at(-1)!.effects.some(effect => effect.target === 'object' && effect.before.exists);
export class ProjectStore {
  /** Wakes held board polls whenever what they would be told may have changed. */
  readonly news = new News();
  readonly effects = new BoardEffects(Date.now, this.news.changed);
  readonly project: string;
  readonly file: string;
  /** What each HTML card shares between the people running it. */
  readonly shared: SharedStates;
  /** Who is connected, when each person was last here and who was removed from the member list. */
  readonly members: Members;
  private current: Board;
  private readonly joinUploads: JoinUploads;
  private chain: Promise<void> = Promise.resolve();
  /** A cleanup of removed cards' shared data failed, so the next save tries it again. */
  private cleanupOwed = false;
  private writer: (file: string, board: Board) => Promise<void>;
  private readonly log: HostLog;
  private constructor(project: string, board: Board, members: Members, writer: (file: string, board: Board) => Promise<void>, log: HostLog) {
    this.members = members;
    this.project = project; this.file = join(project, '.frames', 'board.json'); this.current = freezeBoard(board); this.writer = writer; this.log = log;
    this.shared = new SharedStates(project, board.id, Date.now, log, this.news.changed);
    members.changed = this.news.changed;
    this.joinUploads = new JoinUploads(project);
  }
  static async open(project: string, writer: (file: string, board: Board) => Promise<void> = boardWriter(), log = new HostLog()): Promise<ProjectStore> {
    const folder = join(project, '.frames'); await mkdir(folder, { recursive: true });
    const file = join(folder, 'board.json');
    let board: Board;
    let text: string | undefined;
    try { text = await readFile(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Cannot open ${file}: ${(error as Error).message} Restore a valid board file and retry.`); }
    if (text === undefined) {
      board = createBoard(basename(project), { id: randomUUID(), name: 'Host', kind: 'human', icon: freeIcon({}) });
      await writer(file, board);
    } else {
      try { board = parseBoard(text); } catch (error) { throw new Error(`Cannot open ${file}: ${(error as Error).message} Restore a valid board file and retry.`); }
      // Boards saved before icons existed give everyone a free icon once.
      const participants = withIcons(board.participants);
      if (JSON.stringify(participants) !== JSON.stringify(board.participants)) {
        board = { ...board, participants };
        try { await writer(file, board); } catch (error) { log.error('saving the board', error, { save: true }); throw new Error(`Could not save ${file}: ${(error as Error).message} Check that the folder is writable and retry.`); }
      }
    }
    const store = new ProjectStore(project, board, await Members.open(project, board.id, log), writer, log);
    await store.forgetRemovedCards();
    return store;
  }
  /** A copy of the board to keep and edit. It costs as much as the board is large: `peek` when reading is enough. */
  read(): Board { return clone(this.current); }
  /** The board as it is now, not copied. It is frozen, and a change makes another one, so this one never changes. */
  peek(): Readonly<Board> { return this.current; }
  get boardId(): string { return this.current.id; }
  get ownerId(): string { return this.current.ownerId; }
  get revision(): number { return this.current.revision; }
  /** Who is on the board now, without copying it: read only. */
  get participants(): Readonly<Board['participants']> { return this.current.participants; }
  /** Stores original image or document bytes by content hash. The board references them only after an `asset` command. */
  async addAsset(bytes: Buffer, mediaType: string, name: string): Promise<NewAsset> {
    const asset = this.newAsset(bytes, mediaType, name);
    await this.keep(asset, bytes);
    return asset;
  }
  /** The icon of a guest who has not joined: held apart from the board's files, within a small total, until a save adds it. */
  async addJoinIcon(participantId: string, bytes: Buffer, mediaType: string, name: string): Promise<NewAsset> {
    const asset = this.newAsset(bytes, mediaType, name);
    // A file the host already has takes no more room.
    if (!matches(await readFile(this.assetFile(asset)).catch(() => undefined), asset)) await this.joinUploads.add(participantId, asset, bytes);
    return asset;
  }
  private newAsset(bytes: Buffer, mediaType: string, name: string): NewAsset {
    if (!Object.hasOwn(ASSET_TYPES, mediaType)) throw new BoardError(ASSET_TYPES_MESSAGE, 415);
    if (bytes.length === 0 && !isDocumentType(mediaType)) throw new BoardError('The file is empty.');
    if (bytes.length > MAX_ASSET_BYTES) throw new BoardError('Files can be up to 25 MB.', 413);
    const asset: NewAsset = { id: createHash('sha256').update(bytes).digest('hex'), mediaType, size: bytes.length, name: portableName(name).slice(0, 255) };
    matchingAsset(this.current.assets, asset);
    return asset;
  }
  private async keep(asset: NewAsset, bytes: Buffer) {
    const file = this.assetFile(asset);
    // A file of the right size is trusted only when its bytes hash to its name; a damaged one is written again.
    if (matches(await readFile(file).catch(() => undefined), asset)) return;
    await mkdir(join(file, '..'), { recursive: true });
    await writeFileAtomic(file, bytes);
  }
  /** The file holding a registered asset, or undefined when the board does not reference it. */
  registeredAsset(assetId: string): { file: string; mediaType: string; name: string } | undefined {
    const asset = this.current.assets[assetId];
    return asset && { file: join(this.project, '.frames', asset.path), mediaType: asset.mediaType, name: asset.name };
  }
  /** The pictures a card attached for its HTML, by the `src` its markup uses, as files to read. */
  async cardImages(objectId: string, assetId: string): Promise<Map<string, { mediaType: string; file: string }>> {
    const card = this.current.objects.find(object => object.id === objectId);
    const images = new Map<string, { mediaType: string; file: string }>();
    if (card?.type !== 'document' || card.content.assetId !== assetId || !record(card.content.images)) return images;
    for (const [reference, id] of Object.entries(card.content.images)) {
      const asset = typeof id === 'string' ? this.registeredAsset(id) : undefined;
      if (asset && /^image\/(?:png|jpeg|gif|webp)$/.test(asset.mediaType)) images.set(reference, { mediaType: asset.mediaType, file: asset.file });
    }
    return images;
  }
  htmlCardAsset(objectId: string, incarnation: string, assetId: string) {
    const card = this.current.objects.find(object => object.id === objectId);
    if (card?.type !== 'document' || String(card.incarnation) !== incarnation || card.content.assetId !== assetId) return undefined;
    const asset = this.registeredAsset(assetId);
    if (asset?.mediaType === HTML_TYPE) return { file: asset.file, incarnation: card.incarnation };
  }
  private assetFile(asset: Pick<NewAsset, 'id' | 'mediaType'>) { return join(this.project, '.frames', assetPath(asset)); }
  /** Refuses a save naming a file the host does not have, and answers those still waiting for their guest to join. */
  private async verifyAssets(request: ChangeRequest) {
    // By file, so a save that names one over and over holds it once.
    const waiting = new Map<string, { asset: NewAsset; bytes: Buffer }>();
    for (const command of Array.isArray(request?.commands) ? request.commands : []) {
      if (command?.type !== 'asset' || Object.hasOwn(this.current.assets, command.asset?.id) || !Object.hasOwn(ASSET_TYPES, command.asset?.mediaType) || typeof command.asset?.id !== 'string') continue;
      if (matches(await readFile(this.assetFile(command.asset)).catch(() => undefined), command.asset)) continue;
      const key = assetPath(command.asset);
      const bytes = waiting.get(key)?.bytes ?? await this.joinUploads.read(command.asset);
      if (!matches(bytes, command.asset)) throw new BoardError('The file is missing on the host. Add the file again.');
      waiting.set(key, { asset: command.asset, bytes });
    }
    return [...waiting.values()];
  }
  idle(): Promise<void> { return Promise.all([this.chain, this.members.idle()]).then(() => {}); }
  /**
   * Folds the participant a browser saved as before the local address meant Host into the Host participant, keeping what they did,
   * and carries their private state (cleared and read messages, card storage) along. A participant that is not on the board changes nothing.
   */
  adoptHostBrowser(browserId: string, canAdopt = () => true): Promise<void> {
    return this.serialize(async () => {
      if (!canAdopt()) return;
      const next = freezeBoard(adoptBrowser(this.current, browserId));
      if (next === this.current) return;
      try { await copyAppStorage(this.project, browserId, next.ownerId); }
      catch (error) {
        const thrown = new HostError('FRAMES could not move your card data. Try again.');
        this.log.error('moving HTML card data to Host', error, { thrown });
        throw thrown;
      }
      const scope = { project: this.project, boardId: next.id };
      for (const mark of ['cleared-messages', 'read-mentions'] as const) {
        await addMarks({ ...scope, participantId: next.ownerId, mark }, await readMarks({ ...scope, participantId: browserId, mark }));
      }
      try { await this.writer(this.file, next); }
      catch (error) { throw this.saveFailed(error); }
      this.current = next;
      this.news.changed();
    });
  }

  /**
   * Applies a change as `participantId`. A participant new to the board joins with `profile`, or as the next "Collaborator N", holding the first free icon.
   * The board it returns is the one `peek` gives: read only.
   */
  change(request: ChangeRequest, participantId?: string, profile?: Pick<Actor, 'name' | 'kind' | 'icon'>, beforeSave?: BeforeSave): Promise<ChangeResult> {
    return this.serialize(() => this.commit(request, participantId, { profile, beforeSave }));
  }

  /** Prepare and save an agent write under the same lock as browser saves. `prepare` gets the board to read, as `peek` gives it. */
  changeAgent<T>(participantId: string, prepare: (board: Board) => Promise<{
    result: T;
    request?: ChangeRequest;
    profile?: Pick<Actor, 'name' | 'kind' | 'icon'>;
    agentChange?: AgentChange;
    beforeSave?: BeforeSave;
  }>): Promise<T> {
    return this.serialize(async () => {
      const { result, request, ...saving } = await prepare(this.current);
      if (request) await this.commit(request, participantId, saving);
      return result;
    });
  }

  private saveFailed(cause: unknown) {
    const thrown = new HostError('Could not save .frames/board.json. Check folder permissions and available disk space, then retry.', { cause });
    this.log.error('saving the board', cause, { save: true, thrown });
    return thrown;
  }

  /** Orders host-state writes that depend on the identity of a board participant with changes to the board. */
  serialize<T>(run: () => Promise<T>): Promise<T> {
    const operation = this.chain.then(run);
    this.chain = operation.then(() => {}, () => { /* The caller awaits `operation` and sees its error; this chain only orders the next run. */ });
    return operation;
  }

  private async commit(request: ChangeRequest, participantId: string | undefined,
    { profile, agentChange, beforeSave }: { profile?: Pick<Actor, 'name' | 'kind' | 'icon'> | undefined; agentChange?: AgentChange | undefined; beforeSave?: BeforeSave | undefined }): Promise<ChangeResult> {
    const waiting = await this.verifyAssets(request);
    const actorId = participantId ?? this.current.ownerId;
    let board = this.current;
    if (!Object.hasOwn(board.participants, actorId)) {
      board = { ...board, participants: { ...board.participants, [actorId]: admit(board.participants, actorId, profile) } };
    }
    const { board: next, createdMessages } = applyRequestWithResult(board, request, actorId, undefined, agentChange);
    if (next !== this.current) {
      freezeBoard(next);
      await beforeSave?.(next, createdMessages);
      try {
        // Only an accepted save moves a waiting icon in with the board's files, so a refused one gets past no limit.
        for (const { asset, bytes } of waiting) await this.keep(asset, bytes);
        await this.writer(this.file, next);
      }
      catch (error) { throw this.saveFailed(error); }
      const before = this.current;
      this.current = next;
      this.news.changed();
      // The save is made: a file that cannot be removed now is only logged.
      for (const { asset } of waiting) await this.joinUploads.release(asset).catch((error: unknown) => { this.log.error('removing a waiting icon', error); });
      if (this.cleanupOwed || removesCard(before, next)) await this.forgetRemovedCards();
    }
    return { board: this.current, createdMessages };
  }

  /** A card's shared data goes with the card, so a removal that is later undone brings the card back with none. */
  private async forgetRemovedCards() {
    try { await this.shared.keepOnly(this.current.objects.map(({ id, incarnation }) => ({ objectId: id, incarnation }))); this.cleanupOwed = false; }
    catch (error) { this.cleanupOwed = true; this.log.error('removing the shared data of removed cards', error); }
  }
}
