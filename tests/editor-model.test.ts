import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import { Editor } from '../src/client/editor';
import { initialSync, transition, heldOf, isBusy, type Sync, type SyncEvent } from '../src/client/editor-sync';
import { applyRequest, BoardError, clone, createBoard, type Board, type ChangeRequest } from '../src/domain/board';
import { must, object  } from './helpers';

/** Runs per property. Raise it for a deep check: FRAMES_PROPERTY_RUNS=5000 npx vitest run tests/editor-model.test.ts */
const RUNS = Math.max(1, Number(process.env['FRAMES_PROPERTY_RUNS']) || 200);
const NOTES = ['n0', 'n1'];
const ME = 'guest';
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

/** The host and the line to it: every request waits until a command decides what happens to it. */
class Connection {
  host: Board;
  readonly inflight: { request: ChangeRequest; resolve: (board: Board) => void; reject: (cause: unknown) => void }[] = [];
  /** Requests that never reached the host but might still arrive late. */
  readonly late: ChangeRequest[] = [];
  readonly sent: string[] = [];
  readonly refused = new Set<string>();
  resentRefused: string[] = [];
  constructor() {
    const host = { id: 'host', name: 'Host', kind: 'human' as const };
    let board = createBoard('Project', host);
    for (const id of NOTES) board = applyRequest(board, { id: `create-${id}`, commands: [{ type: 'create', object: object(id) }] }, host.id);
    this.host = board;
  }
  readonly transport = (request: ChangeRequest) => new Promise<Board>((resolve, reject) => {
    if (this.refused.has(request.id)) this.resentRefused.push(request.id);
    this.sent.push(request.id);
    this.inflight.push({ request: clone(request), resolve, reject });
  });
  /** The host applies a request the way the real one does: the first request from a person adds them. */
  apply(request: ChangeRequest) {
    const board = Object.hasOwn(this.host.participants, ME) ? this.host : { ...this.host, participants: { ...this.host.participants, [ME]: { id: ME, name: 'Collaborator 1', kind: 'human' as const } } };
    this.host = applyRequest(board, request, ME);
  }
  /** What happens to the oldest request in flight. */
  settleOldest(fate: Fate, index = 0) {
    const [call] = this.inflight.splice(index % this.inflight.length, 1);
    const lost = new Error('Connection lost');
    // The real host answers a request it already applied from its receipt, before validating anything, so it cannot refuse one.
    const applied = this.host.history.some(entry => entry.id === must(call, 'call').request.id);
    if (fate === 'refuse' && !applied) { this.refused.add(must(call, 'call').request.id); must(call, 'call').reject(new BoardError('The host rejected this change. Correct it and save again.', 400)); return; }
    if (fate === 'lose-request') { this.late.push(must(call, 'call').request); must(call, 'call').reject(lost); return; }
    try { this.apply(must(call, 'call').request); } catch (cause) { must(call, 'call').reject(cause); return; }
    if (fate === 'lose-response') must(call, 'call').reject(lost); else must(call, 'call').resolve(clone(this.host));
  }
  /** A request the editor gave up on arrives at the host after all. */
  arriveLate() {
    const request = this.late.shift()!;
    // The host refuses a change for what is in it, so it refuses every copy.
    if (this.refused.has(request.id)) return;
    try { this.apply(request); } catch { /* the host refuses a request that no longer fits */ }
  }
}
type Fate = 'deliver' | 'lose-response' | 'lose-request' | 'refuse';

type Model = { local: Record<string, string>; undone: Set<string>; edits: number; joins: number; connected: boolean };
type Real = { editor: Editor; connection: Connection; joins: { name: string; result?: 'accepted' | 'refused' }[] };
type Step = fc.AsyncCommand<Model, Real>;

const text = (board: Board, id: string) => String(board.objects.find(o => o.id === id)!.content.text);
function invariants(m: Model, r: Real) {
  const board = r.editor.getSnapshot().board;
  // What the person typed last is always what they see.
  for (const id of NOTES) if (!m.undone.has(id)) expect(text(board, id), `editor shows ${id}`).toBe(m.local[id]);
  // A refused request is never sent again.
  expect(r.connection.resentRefused).toEqual([]);
  // The board shows the person only after the host accepted them.
  if (Object.hasOwn(board.participants, ME)) expect(Object.hasOwn(r.connection.host.participants, ME)).toBe(true);
}
// A command that cannot happen in the system's current state does nothing, so shrinking stays simple.
const gated = (name: string, when: (r: Real) => boolean, run: (m: Model, r: Real) => void | Promise<void>): Step => ({
  check: () => true,
  async run(m: Model, r: Real) { if (!when(r)) return; await run(m, r); await settle(); invariants(m, r); },
  toString: () => name,
});

const commands = [
  fc.constantFrom(...NOTES).map(note => gated(`edit ${note}`, () => true, (m, r) => {
    const value = `value ${++m.edits}`; r.editor.update(note, 'text', value); m.local[note] = value; m.undone.delete(note);
  })),
  fc.constant(gated('save', () => true, (_m, r) => { void r.editor.save(); })),
  fc.constantFrom<Fate>('deliver', 'lose-response', 'lose-request', 'refuse').chain(fate => fc.nat(2).map(i => gated(`${fate} #${i}`, r => r.connection.inflight.length > 0, (_m, r) => r.connection.settleOldest(fate, i)))),
  fc.constant(gated('late arrival', r => r.connection.late.length > 0, (_m, r) => r.connection.arriveLate())),
  fc.boolean().map(up => gated(up ? 'reconnect' : 'disconnect', () => true, (m, r) => { m.connected = up; r.editor.setConnected(up); })),
  fc.constant(gated('host broadcast', () => true, (_m, r) => { r.editor.receive(clone(r.connection.host)); })),
  fc.boolean().map(again => gated('join', r => !r.joins.some(j => !j.result), (m, r) => {
    const name = again && r.joins.length ? r.joins.at(-1)!.name : `Name ${++m.joins}`, record: Real['joins'][number] = { name };
    r.joins.push(record);
    r.editor.join(ME, name).then(() => {
      // The menu closes here: the host must hold the name by now.
      expect(must(r.connection.host.participants[ME], 'r.connection.host.participants[ME]').name).toBe(name); record.result = 'accepted';
    }, () => { record.result = 'refused'; });
  })),
  fc.constant(gated('undo', r => r.editor.canUndo, (m, r) => { void r.editor.reverse('undo'); for (const id of NOTES) m.undone.add(id); })),
];

/** Brings the line back and lets everything finish; returns once the editor has nothing left to say. */
async function recover(r: Real) {
  const { editor, connection } = r;
  editor.setConnected(true);
  for (let round = 0; round < 12; round++) {
    editor.receive(clone(connection.host));
    const saving = editor.save();
    const state = { done: false }; void saving.then(() => { state.done = true; });
    for (let i = 0; i < 40 && !state.done; i++) { await settle(); while (connection.inflight.length) connection.settleOldest('deliver'); await settle(); }
    await saving;
    // Nothing left to send is not yet settled: a refused undo clears with the next poll's board, and a retried one with the next save.
    if (!editor.hasUnsaved() && !connection.inflight.length && editor.getSnapshot().status === 'saved') break;
  }
}

describe('Editor against a connection that drops, delays and refuses', () => {
  it('recovers an edit made during undo after its acknowledgement was lost without applying undo twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'First saved edit');
      const saving = editor.save(); connection.settleOldest('deliver'); await saving;
      const undo = editor.reverse('undo');
      const undoId = must(connection.sent.at(-1), 'undo receipt');
      editor.update('n0', 'text', 'Kept after reconnect');
      connection.settleOldest('lose-response'); await undo;
      expect(editor.getSnapshot().status).toBe('error');
      await recover({ editor, connection, joins: [] });
      expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '', conflict: false });
      expect(text(connection.host, 'n0')).toBe('Kept after reconnect');
      expect(text(editor.getSnapshot().board, 'n0')).toBe('Kept after reconnect');
      expect(connection.sent.filter(id => id === undoId)).toHaveLength(2);
      expect(connection.host.history.filter(entry => entry.id === undoId)).toHaveLength(1);
      expect(connection.resentRefused).toEqual([]);
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('ends saved when the retry of an applied but unanswered save meets a refusing host', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'Saved once');
      const saving = editor.save(); await settle(); connection.settleOldest('lose-response'); await saving;
      // The host already holds this request, so it answers from its receipt; only new content can be refused.
      const retry = editor.save(); await settle(); connection.settleOldest('refuse'); await retry;
      expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
      expect(text(connection.host, 'n0')).toBe('Saved once');
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('clears a refused undo once the board that made it stale arrives', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'Saved before the join');
      const saving = editor.save(); await settle(); connection.settleOldest('deliver'); await saving;
      // The join reaches the host but its answer is lost, so the editor's board is now behind.
      const joining = editor.join(ME, 'Ada').catch(() => undefined); await settle(); connection.settleOldest('lose-response'); await joining;
      const undo = editor.reverse('undo'); await settle(); connection.settleOldest('deliver'); await undo;
      expect(editor.getSnapshot()).toMatchObject({ status: 'error', error: 'The board changed since this action. Undo is unavailable.' });
      editor.receive(clone(connection.host));
      expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
      expect(text(connection.host, 'n0')).toBe('Saved before the join');
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('ends saved after an undo whose answer was lost is retried behind a join', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'Undone');
      const saving = editor.save(); await settle(); connection.settleOldest('deliver'); await saving;
      const undo = editor.reverse('undo'); await settle(); connection.settleOldest('lose-response'); await undo;
      const joining = editor.join(ME, 'Ada'); await settle(); connection.settleOldest('deliver'); await joining;
      const retry = editor.save(); await settle(); connection.settleOldest('deliver'); await retry;
      // The retried undo leaves the status behind; the save the Editor schedules itself brings it up to date.
      await vi.advanceTimersByTimeAsync(500);
      expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
      expect(text(connection.host, 'n0')).toBe('Original · 日本語');
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('keeps a refused change out of the history when its first copy arrives late', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'Refused');
      const saving = editor.save(); await settle(); connection.settleOldest('lose-request'); await saving;
      const retry = editor.save(); await settle(); connection.settleOldest('refuse'); await retry;
      connection.arriveLate();
      expect(text(connection.host, 'n0')).toBe('Original · 日本語');
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('saves an edit made while undo is in flight, then can undo and redo that edit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'First saved edit');
      const saving = editor.save(); connection.settleOldest('deliver'); await saving;
      const undo = editor.reverse('undo');
      editor.update('n0', 'text', 'Typed while undo was saving');
      connection.settleOldest('deliver'); await undo;
      await recover({ editor, connection, joins: [] });

      expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '', conflict: false });
      expect(editor.hasUnsaved()).toBe(false);
      expect(text(editor.getSnapshot().board, 'n0')).toBe('Typed while undo was saving');
      expect(text(connection.host, 'n0')).toBe('Typed while undo was saving');
      expect(editor.canUndo).toBe(true);
      const undoEdit = editor.reverse('undo'); connection.settleOldest('deliver'); await undoEdit;
      expect(text(connection.host, 'n0')).toBe('Original · 日本語');
      expect(editor.canRedo).toBe(true);
      const redoEdit = editor.reverse('redo'); connection.settleOldest('deliver'); await redoEdit;
      expect(text(connection.host, 'n0')).toBe('Typed while undo was saving');
      expect(connection.resentRefused).toEqual([]);
    } finally { editor.dispose(); vi.useRealTimers(); }
  });

  it('never loses a confirmed edit, saves once the connection recovers, never resends a refused change and joins only after acceptance', async () => {
    await fc.assert(fc.asyncProperty(fc.commands(commands, { maxCommands: 24 }), async cmds => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const connection = new Connection();
      const editor = new Editor(clone(connection.host), connection.transport);
      const model: Model = { local: Object.fromEntries(NOTES.map(id => [id, text(connection.host, id)])), undone: new Set(), edits: 0, joins: 0, connected: true };
      const real: Real = { editor, connection, joins: [] };
      try {
        await fc.asyncModelRun(() => ({ model, real }), cmds);
        await recover(real);
        const board = editor.getSnapshot();
        expect(board.status, board.error).toBe('saved'); expect(editor.hasUnsaved()).toBe(false);
        for (const id of NOTES) {
          expect(text(board.board, id), `editor and host agree on ${id}`).toBe(text(connection.host, id));
          if (!model.undone.has(id)) expect(text(connection.host, id), `host holds the last edit to ${id}`).toBe(model.local[id]);
        }
        expect(connection.resentRefused).toEqual([]);
        for (const join of real.joins) if (join.result === 'accepted') expect(Object.hasOwn(connection.host.participants, ME)).toBe(true);
      } finally { editor.dispose(); vi.useRealTimers(); }
    }), { numRuns: RUNS });
  }, Math.max(60_000, RUNS * 40));
});

describe('Editor after the host refuses a change', () => {
  it('stays on the error and sends nothing more until the person edits or retries', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const connection = new Connection(), editor = new Editor(clone(connection.host), connection.transport);
    try {
      editor.update('n0', 'text', 'too long');
      const saving = editor.save(); await settle(); connection.settleOldest('refuse'); await saving;
      expect(editor.getSnapshot().status).toBe('error');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(connection.sent).toHaveLength(1);
      editor.update('n0', 'text', 'corrected');
      await vi.advanceTimersByTimeAsync(600);
      expect(connection.sent).toHaveLength(2); expect(connection.sent[1]).not.toBe(connection.sent[0]);
    } finally { editor.dispose(); vi.useRealTimers(); }
  });
});

describe('the transition function', () => {
  const held = { kind: 'save' as const, request: { id: 'r', commands: [] }, sent: createBoard('P', { id: 'a', name: 'A', kind: 'human' }) };
  const events: SyncEvent[] = [
    { type: 'edited' }, { type: 'received' }, { type: 'reconnected' }, { type: 'save-begin' }, { type: 'save-send', held }, { type: 'save-confirmed' }, { type: 'save-conflict' }, { type: 'save-end' },
    { type: 'save-failed' }, { type: 'save-failed', status: 400 }, { type: 'save-failed', status: 409 }, { type: 'save-failed', status: 500 },
    { type: 'hold-reverse', held: { ...held, kind: 'reverse', direction: 'undo', previousRevision: 1 } }, { type: 'reverse-begin' }, { type: 'reverse-done' }, { type: 'reverse-conflict' },
    { type: 'reverse-failed' }, { type: 'reverse-failed', status: 409 }, { type: 'reverse-failed', status: 404 },
    { type: 'join-begin' }, { type: 'join-done' }, { type: 'join-failed' }, { type: 'decide-begin' }, { type: 'decide-done' }, { type: 'decide-conflict' }, { type: 'decide-failed' },
  ];
  it('is total, and a join or a save never runs while another is in flight', () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(...events), { maxLength: 30 }), sequence => {
      let state: Sync = initialSync;
      for (const event of sequence) {
        const next = transition(state, event);
        if (isBusy(state) && (event.type === 'join-begin' || event.type === 'save-begin')) expect(next).toBe(state);
        if (state.kind === 'conflict') expect(heldOf(next)).toBeUndefined();
        state = next;
      }
    }), { numRuns: RUNS });
  });
  it('closes a join only through its own acceptance', () => {
    const joining = transition(initialSync, { type: 'join-begin' });
    expect(transition(joining, { type: 'join-failed' })).toEqual(initialSync);
    expect(transition(joining, { type: 'save-end' })).toBe(joining);
    expect(transition(joining, { type: 'join-done' })).toEqual({ kind: 'idle', held: undefined });
  });
});
