import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { BoardError } from '../domain/board-model.ts';
import { admitWrite, applySharedWrite, parseSharedWrite, viewOf, type SharedState, type SharedView } from '../domain/shared-state.ts';
import { isRecord } from '../domain/validation.ts';
import { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';

export type CardId = { objectId: string; incarnation: number };
/** The name, without `.json`, of the file that holds one card's shared data. */
export const sharedStateName = (boardId: string, { objectId, incarnation }: CardId) => createHash('sha256').update(JSON.stringify([boardId, objectId, incarnation])).digest('hex');
type Saved = CardId & { revision: number; keys: [string, unknown][]; owned: [string, unknown][] };
const entries = (value: unknown): value is [string, unknown][] => Array.isArray(value)
  && value.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string');

function parseSaved(text: string, card: CardId): SharedState {
  const data: unknown = JSON.parse(text);
  if (!isRecord(data) || data['objectId'] !== card.objectId || data['incarnation'] !== card.incarnation
    || typeof data['revision'] !== 'number' || !Number.isSafeInteger(data['revision']) || data['revision'] < 0
    || !entries(data['keys']) || !entries(data['owned'])) throw new Error('Invalid shared data.');
  return { revision: data['revision'], keys: new Map(data['keys']), owned: new Map(data['owned']) };
}

/**
 * The store each HTML card shares between everyone running it, kept in `.frames/shared-state` beside `board.json`: board data,
 * not history, undo or host state. A card's store belongs to its object and incarnation and goes when the card does.
 */
export class SharedStates {
  /** Differs after every change here and after every start, so a browser knows when to ask again. */
  version = `${randomUUID().slice(0, 8)}.0`;
  private readonly folder: string;
  private readonly loaded = new Map<string, SharedState>();
  private readonly writes = new Map<string, number[]>();
  private chain: Promise<unknown> = Promise.resolve();
  constructor(project: string, private readonly boardId: string, private readonly now = Date.now, private readonly log = new HostLog()) {
    this.folder = join(project, '.frames', 'shared-state');
  }

  private name = (card: CardId) => sharedStateName(this.boardId, card);
  private serialize<T>(run: () => Promise<T>): Promise<T> {
    const operation = this.chain.then(run);
    this.chain = operation.catch(() => { /* The caller sees the error; this chain only orders the next run. */ });
    return operation;
  }

  private async load(card: CardId): Promise<SharedState> {
    const name = this.name(card);
    const known = this.loaded.get(name);
    if (known) return known;
    const text = await readFile(join(this.folder, name + '.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    let state: SharedState = { revision: 0, keys: new Map(), owned: new Map() };
    if (text !== undefined) {
      try { state = parseSaved(text, card); }
      catch { this.log.error('reading an HTML card’s shared data', new Error('The card’s shared data was damaged. It opened with empty shared data.')); }
    }
    this.loaded.set(name, state);
    return state;
  }

  read(card: CardId): Promise<SharedView> { return this.serialize(async () => viewOf(await this.load(card))); }

  /** Applies a write by `participantId`, answering the new state; refuses one that is invalid, too big or too frequent, or for a card no longer on the board. */
  write(card: CardId, participantId: string, input: unknown, onBoard: () => boolean = () => true): Promise<SharedView> {
    return this.serialize(async () => {
      // Checked in turn with removals, so a write queued behind a card's removal cannot bring its store back.
      if (!onBoard()) throw new BoardError('Not found.', 404);
      const write = parseSharedWrite(input);
      const state = await this.load(card), name = this.name(card);
      const counted = admitWrite(this.writes.get(name + participantId) ?? [], this.now());
      if (!counted) throw new BoardError('A card can make 10 changes a second. Wait a moment and try again.', 429);
      this.writes.set(name + participantId, counted);
      const next = applySharedWrite(state, participantId, write);
      const saved: Saved = { ...card, revision: next.revision, keys: [...next.keys], owned: [...next.owned] };
      await mkdir(this.folder, { recursive: true });
      await writeFileAtomic(join(this.folder, name + '.json'), JSON.stringify(saved));
      this.loaded.set(name, next);
      this.version = `${this.version.split('.')[0]}.${Number(this.version.split('.')[1]) + 1}`;
      return viewOf(next);
    });
  }

  /** Forgets the stores of every card not listed: removing a card removes its store, and an undone removal gets none back. */
  keepOnly(cards: CardId[]): Promise<void> {
    return this.serialize(async () => {
      const live = new Set(cards.map(card => this.name(card)));
      for (const file of await readdir(this.folder).catch(() => [] as string[])) {
        const name = file.replace(/\.json$/, '');
        if (!file.endsWith('.json') || live.has(name)) continue;
        await unlink(join(this.folder, file)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
        this.loaded.delete(name);
      }
    });
  }
}

type Person = { name: string; icon?: string | undefined };
/** What a running card is told: the state, the person running it, and the name and icon of each owner of a value. */
export function sharedPayload(view: SharedView, participants: Record<string, Person>, participantId: string | undefined, joined: boolean) {
  const known = (id: string) => Object.hasOwn(participants, id) ? { name: participants[id]!.name, icon: participants[id]!.icon } : undefined;
  const canWrite = joined && participantId !== undefined && known(participantId) !== undefined;
  const people: Record<string, Person> = {};
  for (const id of [...Object.keys(view.owned), ...(canWrite ? [participantId] : [])]) {
    const person = known(id);
    if (person) people[id] = person;
  }
  const me = canWrite ? { id: participantId, ...known(participantId)! } : null;
  // Changes when the state or anything the card learns about people changes, so a reader can tell when it is current.
  const tag = createHash('sha256').update(JSON.stringify([view.revision, me, people])).digest('hex').slice(0, 16);
  return { ...view, me, people, canWrite, tag };
}
