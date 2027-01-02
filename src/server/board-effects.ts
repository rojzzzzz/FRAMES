import { randomUUID } from 'node:crypto';

import type { BoardEffect } from '../domain/board-effect.ts';

/** Transient board-wide effects. Nothing here is written to disk or board history. */
export class BoardEffects {
  private latest: BoardEffect | undefined;
  private last = -Infinity;
  private card: { id: string; at: number } | undefined;
  private readonly receipts = new Map<string, { played: boolean; revision?: number }>();
  constructor(private readonly now = Date.now, private readonly changed = () => {}) {}
  play(kind: BoardEffect['kind'], name: string, card?: string, cardId?: string, request?: string, revision?: number): { played: boolean; revision?: number } {
    const replay = request === undefined ? undefined : this.receipts.get(request);
    if (replay !== undefined) return { ...replay };
    const now = this.now();
    const played = !(now - this.last < 10_000 || (cardId && this.card?.id === cardId && now - this.card.at < 5000));
    const result = { played, ...(revision === undefined ? {} : { revision }) };
    if (request !== undefined) this.receipts.set(request, result);
    if (!played) return result;
    this.last = now;
    if (cardId) this.card = { id: cardId, at: now };
    this.latest = { id: randomUUID(), kind, name, ...(card ? { card } : {}), started: now };
    this.changed();
    return result;
  }
  /** When the effect showing now stops showing, or undefined when none shows. */
  nextChange(): number | undefined { return this.current() ? this.latest!.started + 4000 : undefined; }
  current(): BoardEffect | undefined { return this.latest && this.now() - this.latest.started < 4000 ? { ...this.latest } : undefined; }
}
