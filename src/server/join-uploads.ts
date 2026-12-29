import { mkdir, readFile, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { assetPath, BoardError, type NewAsset } from '../domain/board.ts';
import { writeFileAtomic } from './replace-file.ts';

/** What guests who have not joined may have waiting between them: ten icons of the largest size, less than one ordinary file. */
const MAX_WAITING_BYTES = 20_000_000;
/** A join sends its icon and then its save at once, so an icon still waiting after this was left behind. */
const WAITS_MS = 60_000;

/**
 * The icons of guests who have not joined. Anyone with the Share link can send one, and can get a new cookie whenever they
 * like, so they wait here, apart from the board's files: one for each cookie, a small total for all of them, and only until
 * a save puts one on the board.
 */
export class JoinUploads {
  private readonly folder: string;
  private readonly waiting = new Map<string, { asset: NewAsset; since: number }>();
  private chain: Promise<unknown> | undefined;

  constructor(project: string) { this.folder = join(project, '.frames', 'join-uploads'); }

  /** Keeps `bytes` as the one icon `participantId` has waiting. */
  add(participantId: string, asset: NewAsset, bytes: Buffer): Promise<void> {
    return this.serialize(async () => {
      const now = Date.now();
      for (const [id, { since }] of this.waiting) {
        if (id === participantId) await this.drop(id);
        // A lapsed file Windows will not let go of still counts; it must not stop everyone else's uploads.
        else if (now - since >= WAITS_MS) await this.drop(id).catch(() => { /* Tried again with the next upload. */ });
      }
      const total = [...this.waiting.values()].reduce((sum, upload) => sum + upload.asset.size, 0);
      if (total + asset.size > MAX_WAITING_BYTES) throw new BoardError('Too many uploads right now. Try again in a minute or pick an icon.', 429);
      await mkdir(this.folder, { recursive: true });
      await writeFileAtomic(this.file(asset), bytes);
      this.waiting.set(participantId, { asset, since: now });
    });
  }

  /** The bytes waiting under `asset`'s name, if any. */
  read(asset: NewAsset): Promise<Buffer | undefined> {
    return this.serialize(() => readFile(this.file(asset)).catch(() => undefined));
  }

  /** `asset` is on the board now, so nobody waits for it. */
  release(asset: NewAsset): Promise<void> {
    return this.serialize(async () => {
      for (const [id, upload] of this.waiting) if (this.file(upload.asset) === this.file(asset)) await this.drop(id);
    });
  }

  private file(asset: NewAsset) { return join(this.folder, basename(assetPath(asset))); }

  /** Two guests may wait for the same bytes, so the file goes with the last of them. */
  private async drop(participantId: string) {
    const { asset } = this.waiting.get(participantId)!;
    if (![...this.waiting].some(([id, upload]) => id !== participantId && this.file(upload.asset) === this.file(asset))) await rm(this.file(asset), { force: true });
    this.waiting.delete(participantId);
  }

  private serialize<T>(run: () => Promise<T>): Promise<T> {
    // Who waited for what is forgotten on a restart, so what an earlier run held goes before anything else happens.
    const operation = (this.chain ??= rm(this.folder, { recursive: true, force: true })).then(run);
    this.chain = operation.then(() => {}, () => { /* The caller awaits `operation` and sees its error; this chain only orders the next run. */ });
    return operation;
  }
}
