import { BoardError, clone, diff, overlay, parseBoard, setLocal, type Board, type BoardObject, type ChangeRequest, type Field } from '../domain/board';

export type EditorState = { board: Board; status: 'saved' | 'unsaved' | 'saving' | 'error'; error: string; conflict: boolean };
export type Transport = (request: ChangeRequest) => Promise<Board>;
const rejectedStatuses = new Set([400, 413, 415]);
const retryMessage = 'The board could not be saved. Retry to save your changes.';

export class Editor {
  private base: Board;
  private state: EditorState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private retry: { request: ChangeRequest; sent: Board } | undefined;
  private gestures = 0;
  private transport: Transport;
  constructor(board: Board, transport: Transport = async request => {
    const response = await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      let message = rejectedStatuses.has(response.status) ? 'The host rejected this change. Correct it and save again.' : retryMessage;
      try {
        const body = await response.json();
        if (typeof body?.error === 'string' && body.error) message = body.error;
      } catch { /* The HTTP status still determines whether the change was rejected. */ }
      throw new BoardError(message, response.status);
    }
    try {
      return parseBoard(await response.text());
    } catch (cause) {
      throw new Error('The host returned an invalid save confirmation. Retry to confirm your changes.', { cause });
    }
  }) {
    this.base = clone(board); this.state = { board: clone(board), status: 'saved', error: '', conflict: false }; this.transport = transport;
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private publish(state: EditorState) { this.state = state; for (const listener of this.listeners) listener(); }
  private changed(board: Board) {
    const error = this.retry ? this.state.error : '';
    const status = this.running ? 'saving' : error ? 'error' : diff(this.base, board).length ? 'unsaved' : 'saved';
    this.publish({ ...this.state, board, status, error });
    this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.gestures && !this.state.conflict && (!this.state.error || this.retry)) {
      this.timer = setTimeout(() => { void this.save(); }, 500);
    }
  }
  beginGesture() { this.gestures++; clearTimeout(this.timer); }
  endGesture() { this.gestures = Math.max(0, this.gestures - 1); this.schedule(); }
  update(id: string, field: Field, value: unknown) {
    this.changed({ ...this.state.board, objects: this.state.board.objects.map(o => o.id === id ? setLocal(o, field, value) : o) });
  }
  add(object: BoardObject) {
    this.changed({ ...this.state.board, objects: [...this.state.board.objects, object], order: [...this.state.board.order, object.id] });
  }
  remove(id: string) {
    this.changed({ ...this.state.board, objects: this.state.board.objects.filter(o => o.id !== id), order: this.state.board.order.filter(v => v !== id) });
  }
  layer(id: string, direction: -1 | 1) {
    const order = [...this.state.board.order], index = order.indexOf(id), destination = index + direction;
    if (index < 0 || destination < 0 || destination >= order.length) return;
    [order[index], order[destination]] = [order[destination], order[index]];
    this.changed({ ...this.state.board, order });
  }
  hasUnsaved(): boolean { return !!this.retry || diff(this.base, this.state.board).length > 0; }
  save(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    const work = async () => {
      while (this.retry || diff(this.base, this.state.board).length) {
        const batch = this.retry ?? { request: { id: crypto.randomUUID(), commands: diff(this.base, this.state.board) }, sent: clone(this.state.board) };
        this.retry = batch;
        this.publish({ ...this.state, status: 'saving', error: '', conflict: false });
        try {
          const confirmed = await this.transport(batch.request);
          const later = diff(batch.sent, this.state.board);
          this.base = clone(confirmed); this.retry = undefined;
          this.publish({ board: overlay(confirmed, later), status: later.length ? 'saving' : 'saved', error: '', conflict: false });
        } catch (cause) {
          const status = cause instanceof BoardError ? cause.status : undefined;
          if (status !== undefined && rejectedStatuses.has(status)) {
            // Confirmed rejections can be rebuilt from the latest local edits.
            // An uncertain outcome must keep the original request and its receipt ID.
            this.retry = undefined;
            if (diff(batch.sent, this.state.board).length) continue;
            clearTimeout(this.timer);
          }
          const error = cause instanceof Error && cause.message ? cause.message : retryMessage;
          this.publish({ ...this.state, status: 'error', error, conflict: status === 409 });
          return;
        }
      }
      if (this.state.status !== 'saved') {
        this.publish({ ...this.state, status: 'saved', error: '', conflict: false });
      }
    };
    this.running = work().finally(() => { this.running = undefined; }); return this.running;
  }
  dispose() { clearTimeout(this.timer); this.listeners.clear(); }
}
