import { clone, diff, overlay, parseBoard, setLocal, type Board, type BoardObject, type ChangeRequest, type Field } from '../domain/board';

export type EditorState = { board: Board; status: 'saved' | 'unsaved' | 'saving' | 'error'; error: string; conflict: boolean };
export type Transport = (request: ChangeRequest) => Promise<Board>;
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
    const source = await response.text();
    if (!response.ok) {
      const error = new Error(JSON.parse(source).error ?? 'The board could not be saved. Retry to save your changes.') as Error & { conflict?: boolean };
      error.conflict = response.status === 409; throw error;
    }
    return parseBoard(source);
  }) {
    this.base = clone(board); this.state = { board: clone(board), status: 'saved', error: '', conflict: false }; this.transport = transport;
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private publish(state: EditorState) { this.state = state; for (const listener of this.listeners) listener(); }
  private changed(board: Board) {
    this.publish({ ...this.state, board, status: this.running ? 'saving' : this.state.error ? 'error' : diff(this.base, board).length ? 'unsaved' : 'saved' });
    this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.gestures && !this.state.error) this.timer = setTimeout(() => { void this.save(); }, 500);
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
          const error = cause as Error & { conflict?: boolean };
          this.publish({ ...this.state, status: 'error', error: error.message || 'The board could not be saved. Retry to save your changes.', conflict: !!error.conflict });
          break;
        }
      }
    };
    this.running = work().finally(() => { this.running = undefined; }); return this.running;
  }
  dispose() { clearTimeout(this.timer); this.listeners.clear(); }
}
