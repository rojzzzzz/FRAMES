import { isId } from './validation.ts';
import { revision } from './board-validation.ts';
import type { Board, Effect } from './board-model.ts';

/** An object and its position, back to front, in the stack. */
type Place = [position: number, objectId: string];
type OrderChange = Extract<Effect, { target: 'order-change' }>;

/** Records which objects left their place in the stack (`before`) and where they are now (`after`). The rest keep their relative order. */
export function orderChange(before: string[], after: string[], beforeVersion: number): OrderChange {
  let start = 0, oldEnd = before.length, newEnd = after.length;
  while (start < oldEnd && start < newEnd && before[start] === after[start]) start++;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd--; newEnd--; }

  // The most objects that can stay: the longest run of `after` whose old positions rise.
  const oldPosition = new Map<string, number>();
  for (let i = start; i < oldEnd; i++) oldPosition.set(before[i]!, i);
  type Run = { old: number; now: number; previous: Run | undefined };
  const runs: Run[] = []; // runs[n] ends the run of n + 1 objects with the lowest last old position
  for (let now = start; now < newEnd; now++) {
    const old = oldPosition.get(after[now]!);
    if (old === undefined) continue;
    let low = 0, high = runs.length;
    while (low < high) { const middle = (low + high) >> 1; if (runs[middle]!.old < old) low = middle + 1; else high = middle; }
    runs[low] = { old, now, previous: runs[low - 1] };
  }
  const stayedOld = new Set<number>(), stayedNow = new Set<number>();
  for (let run = runs.at(-1); run; run = run.previous) { stayedOld.add(run.old); stayedNow.add(run.now); }

  const places = (order: string[], end: number, stayed: Set<number>) => {
    const moved: Place[] = [];
    for (let i = start; i < end; i++) if (!stayed.has(i)) moved.push([i, order[i]!]);
    return moved;
  };
  return { target: 'order-change', before: { exists: true, value: places(before, oldEnd, stayedOld) },
    after: { exists: true, value: places(after, newEnd, stayedNow) }, beforeVersion };
}

/** The stack before `effect`, from the stack it left; undefined when the effect does not fit that stack. */
export function orderBefore(order: string[], effect: OrderChange): string[] | undefined {
  const left = effect.before.value as Place[], arrived = new Map(effect.after.value as Place[]);
  for (const [position, objectId] of arrived) if (order[position] !== objectId) return;
  const stayed = order.filter((_, position) => !arrived.has(position)), before: string[] = [];
  let next = 0;
  for (const [position, objectId] of left) {
    while (before.length < position) { if (next === stayed.length) return; before.push(stayed[next++]!); }
    before.push(objectId);
  }
  return before.concat(stayed.slice(next));
}

/** Saved places: rising positions, each with a different object ID. */
export const isPlaces = (value: unknown): value is Place[] => Array.isArray(value) && value.every((place: unknown, i) =>
  Array.isArray(place) && place.length === 2 && revision(place[0]) && isId(place[1]) && (i === 0 || place[0] > (value[i - 1] as Place)[0])) &&
  new Set(value.map((place: Place) => place[1])).size === value.length;

const isOrder = (value: unknown): value is string[] => Array.isArray(value) && value.every(isId) && new Set(value).size === value.length;

/** Builds that cannot read `order-change` refuse a version 2 board and ask for a compatible FRAMES. */
export const ORDER_CHANGE_VERSION = 2;
export const boardVersion = (board: Board): Board['version'] =>
  board.history.some(entry => entry.effects.some(effect => effect.target === 'order-change')) ? ORDER_CHANGE_VERSION : 1;

/** Boards once saved the whole stack twice for each order change. Rewrites those effects as `order-change`,
 * walking back from the current stack. Stops at the first effect that does not lead to the stack after it, so
 * everything rewritten can be rebuilt exactly. */
export function compactOrderHistory(board: Board): void {
  if (!board.history.some(entry => entry.effects.some(effect => effect.target === 'order'))) return;
  let order: string[] | undefined = board.order;
  for (let e = board.history.length - 1; e >= 0; e--) for (const effect of [...board.history[e]!.effects].reverse()) {
    if (effect.target === 'order-change') {
      order = orderBefore(order, effect);
      if (!order) return;
    } else if (effect.target === 'order') {
      const before = effect.before.value, after = effect.after.value, current: string[] = order;
      if (!isOrder(before) || !isOrder(after) || after.length !== current.length || after.some((objectId, i) => objectId !== current[i])) return;
      const compact = orderChange(before, after, effect.beforeVersion);
      effect.before.value = compact.before.value; effect.after.value = compact.after.value;
      Object.assign(effect, { target: compact.target });
      order = before;
    }
  }
}
