import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';
import { HostError, type HostLog } from './host-log.ts';
import type { Board } from '../domain/board.ts';
import type { MemberView, Removal } from '../domain/members.ts';
import { isRecord } from '../domain/validation.ts';

/**
 * How long after its last poll a guest's board still counts as open. An open board polls every 750 ms, a background tab is
 * slowed to about one poll a second and a request over the Share link may take its full 3 s timeout, so 15 s rides out
 * several missed polls while someone who closed their tab is past almost at once.
 */
const ONLINE_MS = 15_000;
/** A last-seen time is written at most this often for each person, so polling does not keep the disk busy. */
const SAVE_MS = 60_000;

/**
 * Who on the board is connected, when each person was last here and who the Host removed from the member list (ADR 0010).
 * Host state in `.frames/members.json`, never part of the board: removal hides a name from the list and @ suggestions and
 * changes nothing they made.
 */
export class Members {
  /** Called when someone arrives or the member list changes, so held board polls hear of it. */
  changed: () => void = () => {};
  private readonly file: string;
  private readonly boardId: string;
  private readonly log: HostLog;
  /** When each guest's board last polled, in this run of the host only: an open connection, not saved history. */
  private readonly polls = new Map<string, number>();
  /** The Host's own open board. It is presence only: the Host has no last-seen time and is never removed. */
  private host: { id: string; polled: number } | undefined;
  /** When each person who has had the board open arrived: their first poll after being offline. */
  private readonly arrived = new Map<string, number>();
  /** The last-seen times written to the file. */
  private readonly saved: Map<string, number>;
  private readonly removed: Set<string>;
  private writing: Promise<unknown> = Promise.resolve();

  private constructor(file: string, boardId: string, log: HostLog, saved: Map<string, number>, removed: Set<string>) {
    this.file = file; this.boardId = boardId; this.log = log; this.saved = saved; this.removed = removed;
  }

  static async open(project: string, boardId: string, log: HostLog): Promise<Members> {
    const file = join(project, '.frames', 'members.json');
    const saved = new Map<string, number>(), removed = new Set<string>();
    try {
      const state: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (isRecord(state) && state['boardId'] === boardId) {
        if (isRecord(state['lastSeen'])) for (const [id, time] of Object.entries(state['lastSeen'])) {
          const parsed = Date.parse(String(time));
          if (Number.isFinite(parsed)) saved.set(id, parsed);
        }
        if (Array.isArray(state['removed'])) for (const id of state['removed']) removed.add(String(id));
      }
    } catch (error) {
      // Who was here when is not worth keeping the board from opening.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log.error('reading who was last on the board', error);
    }
    return new Members(file, boardId, log, saved, removed);
  }

  /** The people the Host removed from the member list who have not come back. */
  removedIds(): string[] { return [...this.removed]; }

  /** A guest's open board asked for the board: it is connected, and someone who was removed is a member again. */
  polled(id: string): void {
    const now = Date.now(), arriving = !this.online(id);
    this.arrive(id, now);
    this.polls.set(id, now);
    const back = this.removed.delete(id);
    if (arriving || back) this.changed();
    if (back || now - (this.saved.get(id) ?? -Infinity) >= SAVE_MS) {
      void this.save().catch((error: unknown) => { this.log.error('saving who was last on the board', error); });
    }
  }

  /** The Host's open board asked for the board. */
  hostPolled(id: string): void {
    const now = Date.now(), arriving = !this.online(id);
    this.arrive(id, now);
    this.host = { id, polled: now };
    if (arriving) this.changed();
  }

  /** Who has the board open now, the Host included, whoever arrived last first. */
  onlineIds(): string[] {
    return [...this.arrived].filter(([id]) => this.online(id)).sort(([, a], [, b]) => b - a).map(([id]) => id);
  }

  /** When the first person online now goes offline unless their board asks again, or undefined when nobody is online. */
  nextChange(): number | undefined {
    const times = [...this.arrived.keys()].filter(id => this.online(id)).map(id => (id === this.host?.id ? this.host.polled : this.polls.get(id)!) + ONLINE_MS);
    return times.length ? Math.min(...times) : undefined;
  }

  /** The guests on the member list: those connected now, and the rest with when they were last here, most recent first. */
  view(board: Pick<Board, 'participants' | 'ownerId' | 'history'>): MemberView {
    const members = this.removableIds(board);
    const changed = new Map<string, number>();
    for (const entry of board.history) changed.set(entry.actorId, Date.parse(entry.timestamp));
    // Someone who has not polled since this was first recorded was at least here for their last change.
    const lastSeen = (id: string) => this.polls.get(id) ?? this.saved.get(id) ?? changed.get(id);
    const past = members.filter(id => !this.online(id))
      .sort((a, b) => (lastSeen(b) ?? 0) - (lastSeen(a) ?? 0))
      .map((id): MemberView['past'][number] => { const time = lastSeen(id); return time === undefined ? { id } : { id, lastSeen: new Date(time).toISOString() }; });
    return { online: members.filter(id => this.online(id)), past };
  }

  /**
   * Takes `ids` off the member list, except those connected at this moment, who are `kept`. The check and the removal happen
   * together, so nobody can reconnect between them. The Host, agents and unknown IDs are never removed.
   */
  async remove(ids: readonly string[], board: Pick<Board, 'participants' | 'ownerId'>): Promise<Pick<Removal, 'removed' | 'kept'>> {
    const members = new Set(this.removableIds(board)), asked = [...new Set(ids)].filter(id => members.has(id));
    const kept = asked.filter(id => this.online(id)), removed = asked.filter(id => !this.online(id));
    for (const id of removed) this.removed.add(id);
    if (removed.length) this.changed();
    if (removed.length) {
      try { await this.save(); }
      catch (error) {
        for (const id of removed) this.removed.delete(id);
        this.log.error('saving the member list', error);
        throw new HostError('Could not save the member list. Check folder permissions and available disk space, then retry.', { cause: error });
      }
    }
    return { removed, kept };
  }

  /** Resolves once everything is on disk, including the polls since the last write, so a quit keeps the latest last-seen times. */
  async idle(): Promise<void> {
    if ([...this.polls].some(([id, time]) => this.saved.get(id) !== time)) {
      await this.save().catch((error: unknown) => { this.log.error('saving who was last on the board', error); });
    }
    await this.writing;
  }

  /** The people who can be removed: guests who are on the member list. */
  private removableIds(board: Pick<Board, 'participants' | 'ownerId'>): string[] {
    return Object.values(board.participants).filter(actor => actor.kind === 'human' && actor.id !== board.ownerId && !this.removed.has(actor.id)).map(actor => actor.id);
  }

  private arrive(id: string, now: number): void {
    if (!this.online(id)) this.arrived.set(id, now);
  }

  private online(id: string): boolean {
    const polled = id === this.host?.id ? this.host.polled : this.polls.get(id);
    return polled !== undefined && Date.now() - polled < ONLINE_MS;
  }

  /** Writes every last-seen time and removal, one write at a time. */
  private save(): Promise<void> {
    for (const [id, time] of this.polls) this.saved.set(id, time);
    const state = JSON.stringify({
      boardId: this.boardId,
      lastSeen: Object.fromEntries([...this.saved].map(([id, time]) => [id, new Date(time).toISOString()])),
      removed: [...this.removed],
    });
    const write = this.writing.then(() => writeFileAtomic(this.file, state));
    this.writing = write.catch(() => { /* The caller of this write reports its error; the chain only orders writes. */ });
    return write;
  }
}
