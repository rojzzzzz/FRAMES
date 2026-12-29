import { BoardError } from './board-model.ts';
import { isRecord } from './validation.ts';

export const maxSharedBytes = 64 * 1024;
const sharedWritesPerSecond = 10;
const maxSharedKeyLength = 128;

/** What a card keeps for everyone running it: shared keys, and one value for each participant. */
export type SharedState = { revision: number; keys: Map<string, unknown>; owned: Map<string, unknown> };
export type SharedSnapshot = { objectId: string; incarnation: number; revision: number; keys: [string, unknown][]; owned: [string, unknown][] };

/** The shared data format used by live cards and portable archives. */
export function parseSharedSnapshot(text: string): SharedSnapshot | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!isRecord(value)) return undefined;
  const { objectId, incarnation, revision, keys, owned } = value;
  const entries = (list: unknown): list is [string, unknown][] => Array.isArray(list)
    && list.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string');
  const count = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0;
  return typeof objectId === 'string' && objectId && count(incarnation) && count(revision) && entries(keys) && entries(owned)
    ? { objectId, incarnation, revision, keys, owned } : undefined;
}
/** A write to one shared key, or to the writer's own value. A missing value removes it. */
export type SharedWrite = { key: string; value?: unknown } | { mine: true; value?: unknown };
/** What a card is shown. */
export type SharedView = { revision: number; keys: Record<string, unknown>; owned: Record<string, unknown> };

const invalid = () => new BoardError('This change to shared data is not valid.');

export function parseSharedWrite(input: unknown): SharedWrite {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid();
  const { key, mine, value, ...rest } = input as Record<string, unknown>;
  if (Object.keys(rest).length) throw invalid();
  if (mine === true && key === undefined) return value === undefined ? { mine } : { mine, value };
  if (mine !== undefined || typeof key !== 'string' || !key || key.length > maxSharedKeyLength) throw invalid();
  return value === undefined ? { key } : { key, value };
}

/** The state after `participantId` makes `write`; a participant's own value is only ever theirs. */
export function applySharedWrite(state: SharedState, participantId: string, write: SharedWrite): SharedState {
  const keys = new Map(state.keys), owned = new Map(state.owned);
  const [target, name] = 'mine' in write ? [owned, participantId] : [keys, write.key];
  if (write.value === undefined) target.delete(name); else target.set(name, write.value);
  const next = { revision: state.revision + 1, keys, owned };
  if (sharedBytes(next) > maxSharedBytes) throw new BoardError('A card can keep up to 64 KiB of shared data.', 413);
  return next;
}

const sharedBytes = ({ keys, owned }: Pick<SharedState, 'keys' | 'owned'>) =>
  Buffer.byteLength(JSON.stringify({ keys: [...keys], owned: [...owned] }));

export const viewOf = ({ revision, keys, owned }: SharedState): SharedView => ({ revision, keys: Object.fromEntries(keys), owned: Object.fromEntries(owned) });

/** The write times that still count against a participant's limit, or undefined when one more would pass it. */
export function admitWrite(times: readonly number[], now: number): number[] | undefined {
  const recent = times.filter(time => time > now - 1000);
  return recent.length >= sharedWritesPerSecond ? undefined : [...recent, now];
}
