/**
 * Says when anything a browser learns from the board poll may have changed: the board, who is here, agents at work, effects,
 * debates, the shared data of cards. A held poll waits on it instead of the browser asking again and again.
 */
export class News {
  private readonly listeners = new Set<() => void>();
  /** How many polls are waiting now. */
  get waiting() { return this.listeners.size; }
  /** Wakes every poll waiting now. */
  readonly changed = (): void => {
    const woken = [...this.listeners];
    this.listeners.clear();
    for (const wake of woken) wake();
  };
  /** Resolves at the next change, after `ms`, or once `signal` aborts, whichever comes first. */
  next(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || ms <= 0) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); this.listeners.delete(done); resolve(); };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
      this.listeners.add(done);
    });
  }
}
