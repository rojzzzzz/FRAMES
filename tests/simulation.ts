import { vi } from 'vitest';
import { Editor, newObject } from '../src/client/editor';
import { BoardError, CONTAINER_TYPES, clone, diff, parseBoard, serializeBoard, type Board, type ChangeRequest } from '../src/domain/board';
import { ICONS } from '../src/domain/participant-icons';
import { nameKey } from '../src/domain/participants';
import { joinRefusal } from '../src/server/access';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

/**
 * A deterministic simulation of several browsers and one agent saving to one board store.
 * Everything that can differ between runs comes from one seed: who does what, which message arrives next,
 * which messages are lost, and when the disk is busy. `FRAMES_SIM_SEED=<seed>` replays a run exactly.
 */

/** A small seeded generator (mulberry32). */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number) => Math.floor(next() * below);
  return { next, int, chance: (p: number) => next() < p, pick: <T>(items: readonly T[]): T => items[int(items.length)] };
}
type Random = ReturnType<typeof random>;

/** The disk under the board file. It can refuse a write the way Windows does while antivirus holds the file, in bursts. */
class FlakyDisk {
  /** What the board file holds. */
  text: string | undefined;
  failures = 0;
  private burst = 0;
  rate = 0;
  constructor(private readonly dice: Random) {}
  readonly writer = async (_file: string, board: Board): Promise<void> => {
    if (this.burst === 0 && this.dice.chance(this.rate)) this.burst = 1 + this.dice.int(3);
    if (this.burst > 0) {
      this.burst--; this.failures++;
      const code = this.dice.pick(['EBUSY', 'EPERM', 'EACCES']);
      throw Object.assign(new Error(`${code}: resource busy or locked, rename 'board.json'`), { code });
    }
    this.text = serializeBoard(board);
  };
}

type Delivery =
  | { kind: 'request'; editor: number; request: ChangeRequest; resolve: (board: Board) => void; reject: (cause: unknown) => void }
  | { kind: 'update'; editor: number; board: Board };

/** What the network does to a request in flight. */
type Fate = 'deliver' | 'lose-request' | 'lose-response' | 'duplicate';

/** Each browser draws from its own names, so a name is rarely refused; the host decides what the same name means (the domain's `nameKey`). */
const NAMES = ['Ada', 'Bo', 'Cy', 'Di'];
/** Few icons, so people reach for the same one. */
const SOME_ICONS = ICONS.slice(0, 3);
const AGENT = { id: 'agent-1', profile: { name: 'Claude Code', kind: 'agent' as const, icon: 'agents/claude-code' } };

/**
 * `orphans` is what to do when a browser shows an object inside a section that is gone (open question, see the known test):
 * 'fail' stops with the broken rule; 'tag' ends the run there and marks it `knownOrphan`, so it is counted and never hidden.
 */
export type Options = { peers?: number; orphans?: 'fail' | 'tag' };
/** Why a browser was reloaded: the person's own choice mid-run, or after the network and disk recovered because of a conflict or a refusal that resending cannot fix. */
type Reloads = { action: number; conflict: number; rejected: number };
export type Outcome = { seed: number; steps: number; trace: string[]; digest: string; diskFailures: number; reloads: Reloads; knownOrphan: boolean };

/** Checks the rules every board must keep, whatever happened to get it there. Throws on the first broken one. */
export function checkBoardRules(board: Board, disk?: string): void {
  const problem = (text: string): never => { throw new Error(`Board rule broken: ${text}`); };
  try { if (JSON.stringify(parseBoard(serializeBoard(board))) !== JSON.stringify(board)) problem('parseBoard changed the board it was given.'); }
  catch (cause) { if (cause instanceof Error && cause.message.startsWith('Board rule broken')) throw cause; problem(`parseBoard refuses it: ${(cause as Error).message}`); }
  if (board.revision !== board.history.length) problem(`revision ${board.revision} is not the history length ${board.history.length}.`);
  const holders = new Map<string, string>(), names = new Map<string, string>();
  for (const [id, actor] of Object.entries(board.participants)) {
    if (actor.id !== id) problem(`participant ${id} is filed under another id.`);
    if (actor.icon !== undefined && !actor.icon.startsWith('asset/')) {
      if (holders.has(actor.icon)) problem(`${holders.get(actor.icon)} and ${id} both hold the icon ${actor.icon}.`);
      holders.set(actor.icon, id);
    }
    const key = nameKey(actor.name);
    if (names.has(key)) problem(`${names.get(key)} and ${id} are both called ${actor.name}.`);
    names.set(key, id);
  }
  const ids = new Set(board.objects.map(o => o.id));
  if (ids.size !== board.objects.length) problem('two objects share an id.');
  if (board.order.length !== ids.size || board.order.some(id => !ids.has(id)) || new Set(board.order).size !== ids.size) problem('the order does not list each object once.');
  for (const o of board.objects) {
    if (!o.parent) continue;
    const parent = board.objects.find(p => p.id === o.parent);
    if (!parent) problem(`${o.id} sits in ${o.parent}, which is missing.`);
    else if (!CONTAINER_TYPES.includes(parent.type)) problem(`${o.id} sits in ${parent.id}, which is a ${parent.type}.`);
    for (let up: string | null | undefined = o.parent, hops = 0; up; up = board.objects.find(p => p.id === up)?.parent) if (up === o.id || ++hops > ids.size) problem(`${o.id} sits inside itself.`);
  }
  for (const c of board.connections) for (const end of [c.ends.source.objectId, c.ends.target.objectId]) if (!ids.has(end)) problem(`connector ${c.id} ends at ${end}, which is missing.`);
  if (disk !== undefined && disk !== serializeBoard(board)) problem('the board file differs from the board the host serves.');
}

/** What a person looking at a browser must never see: an object inside something that is not there. */
function checkShownBoard(board: Board): void {
  const ids = new Set(board.objects.map(o => o.id));
  for (const o of board.objects) if (o.parent && !ids.has(o.parent)) throw new Error(`Board rule broken: ${o.id} sits in ${o.parent}, which is missing.`);
  for (const c of board.connections) for (const end of [c.ends.source.objectId, c.ends.target.objectId]) if (!ids.has(end)) throw new Error(`Board rule broken: connector ${c.id} ends at ${end}, which is missing.`);
}

/** A browser shows an object inside a missing section: the open question the known test pins. */
class OrphanShown extends Error {}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const compact = (board: Board) => JSON.stringify(board);

class Simulation {
  readonly trace: string[] = [];
  readonly dice: Random;
  readonly disk: FlakyDisk;
  readonly queue: Delivery[] = [];
  /** Requests the network lost that may still turn up. */
  readonly late: { editor: number; request: ChangeRequest }[] = [];
  readonly editors: Editor[] = [];
  readonly joined: boolean[] = [];
  readonly joinsInFlight: boolean[] = [];
  store!: ProjectStore;
  folder = '';
  loss = 0;
  reloads: Reloads = { action: 0, conflict: 0, rejected: 0 };
  /** The status of the last answer each browser got: 4xx means the host refused the content. */
  readonly lastStatus: (number | undefined)[] = [];
  counter = 0;
  private readonly peers: number;
  constructor(readonly seed: number, peers: number) {
    this.dice = random(seed); this.disk = new FlakyDisk(random(seed ^ 0x9E3779B9)); this.peers = peers;
  }
  pid = (editor: number) => editor === 0 ? this.store.ownerId : `guest-${editor}`;
  /** Names for the trace: the host's id is random, so it is never printed. */
  label = (editor: number) => editor === 0 ? 'host' : `guest-${editor}`;
  log(line: string) { this.trace.push(line); }

  async start() {
    this.folder = await project('sim ');
    this.store = await ProjectStore.open(this.folder, this.disk.writer);
    this.loss = this.dice.pick([0.05, 0.2, 0.4]);
    // A board with something on it, so the first edits can already collide.
    const base = this.store.read(), seed = new Editor(base, async () => base);
    for (let n = 0; n < 10; n++) seed.add(newObject(base, `seed-${n}`, n >= 8 ? 'section' : 'note', { x: n * 300, y: 0, text: `seed ${n}` }));
    const commands = diff(base, seed.getSnapshot().board); seed.dispose();
    await this.store.change({ id: 'seed', commands }, this.store.ownerId);
    this.disk.rate = this.dice.pick([0, 0.1, 0.3]);
    for (let i = 0; i < this.peers; i++) { this.editors.push(this.newEditor(i)); this.joined.push(i === 0); this.joinsInFlight.push(false); this.lastStatus.push(undefined); }
    this.check('start');
  }
  newEditor(index: number) {
    return new Editor(this.store.read(), request => new Promise<Board>((resolve, reject) => { this.queue.push({ kind: 'request', editor: index, request: clone(request), resolve, reject }); }));
  }

  /** The host answers a request as the real one does. */
  async serve(editor: number, request: ChangeRequest): Promise<Board> {
    const participantId = this.pid(editor);
    if (!Object.hasOwn(this.store.read().participants, participantId)) {
      const refusal = joinRefusal(request.commands, participantId);
      if (refusal) throw new BoardError(String((refusal.body as { error: string }).error), refusal.status);
    }
    try { return (await this.store.change(request, participantId)).board; }
    catch (cause) { throw cause instanceof BoardError ? cause : new BoardError('The board could not be saved. Retry to save your changes.', 500); }
  }
  announce() {
    for (let i = 0; i < this.editors.length; i++) {
      for (let j = this.queue.length - 1; j >= 0; j--) if (this.queue[j].kind === 'update' && this.queue[j].editor === i && this.dice.chance(0.5)) this.queue.splice(j, 1);
      if (!this.dice.chance(this.loss)) this.queue.push({ kind: 'update', editor: i, board: this.store.read() });
    }
  }

  async deliver() {
    if (!this.queue.length && !this.late.length) return;
    if (this.late.length && (!this.queue.length || this.dice.chance(0.2))) {
      const [{ editor, request }] = this.late.splice(this.dice.int(this.late.length), 1);
      this.log(`late arrival of a lost request from ${this.label(editor)}`);
      await this.serve(editor, request).then(() => this.announce(), () => undefined);
      return;
    }
    const [message] = this.queue.splice(this.dice.int(this.queue.length), 1);
    if (message.kind === 'update') { this.log(`broadcast reaches editor ${message.editor}`); this.editors[message.editor].receive(message.board); return; }
    const fate: Fate = this.dice.chance(this.loss) ? this.dice.pick<Fate>(['lose-request', 'lose-response', 'duplicate']) : 'deliver';
    const { editor, request, resolve, reject } = message;
    this.log(`${fate}: ${this.label(editor)} sends ${request.commands.map(c => c.type).join(',') || 'nothing'}`);
    const lost = new Error('Connection lost');
    if (fate === 'lose-request') { this.late.push({ editor, request }); this.lastStatus[editor] = undefined; reject(lost); return; }
    let result: Board;
    try {
      result = await this.serve(editor, request);
      if (fate === 'duplicate') await this.serve(editor, request);
    } catch (cause) { this.lastStatus[editor] = cause instanceof BoardError ? cause.status : undefined; reject(cause); return; }
    this.lastStatus[editor] = undefined;
    this.joined[editor] ||= Object.hasOwn(result.participants, this.pid(editor));
    this.announce();
    if (fate === 'lose-response') reject(lost); else resolve(result);
  }

  /** Something a person does in browser `i`. */
  act(i: number) {
    const editor = this.editors[i], snap = editor.getSnapshot(), board = snap.board, pid = this.pid(i);
    const who = `editor ${i}`;
    if (!this.joined[i]) {
      if (this.joinsInFlight[i]) return this.log(`${who} waits for the join menu`);
      const name = this.nameFor(i), icon = this.dice.chance(0.7) ? this.dice.pick(SOME_ICONS) : undefined;
      this.joinsInFlight[i] = true;
      this.log(`${who} joins as ${name} with ${icon ?? 'no icon'}`);
      editor.join(pid, name, icon).then(() => { this.joined[i] = true; }, () => undefined).finally(() => { this.joinsInFlight[i] = false; });
      return;
    }
    const objects = board.objects, any = () => objects.length ? this.dice.pick(objects) : undefined;
    const containers = objects.filter(o => CONTAINER_TYPES.includes(o.type));
    const uid = () => `${this.seed}-${++this.counter}`;
    const target = any();
    const actions: [weight: number, run: () => void][] = [
      [2, () => { if (target) { const text = `text ${uid()}`; this.log(`${who} types "${text}" in ${target.id}`); editor.update(target.id, 'text', text); } }],
      [2, () => {
        const parent = containers.length && this.dice.chance(0.5) ? this.dice.pick(containers) : undefined, id = `n-${uid()}`;
        this.log(`${who} adds ${id}${parent ? ` inside ${parent.id}` : ''}`);
        editor.add(newObject(board, id, 'note', { x: this.dice.int(500), y: this.dice.int(500), text: id, parent: parent?.id ?? null }));
      }],
      [2, () => { if (target) { this.log(`${who} removes ${target.id}`); editor.remove(target.id); } }],
      [2, () => { if (target) { const x = this.dice.int(800); this.log(`${who} moves ${target.id} to x=${x}`); editor.update(target.id, 'geometry', { ...target.geometry, x }); } }],
      [1, () => { if (target) { const parent = containers.length && this.dice.chance(0.8) ? this.dice.pick(containers) : undefined; this.log(`${who} puts ${target.id} in ${parent?.id ?? 'the canvas'}`); editor.reparent(target.id, parent?.id ?? null); } }],
      [1, () => { const a = any(), b = any(); if (a && b) { this.log(`${who} groups ${a.id} and ${b.id}`); editor.group(a.id === b.id ? [a.id] : [a.id, b.id]); } }],
      [2, () => { const a = any(), b = any(); if (a && b && a.id !== b.id) { this.log(`${who} connects ${a.id} to ${b.id}`); editor.connect(a.id, b.id); } }],
      [2, () => { if (board.connections.length) { const c = this.dice.pick(board.connections); this.log(`${who} removes connector ${c.id}`); editor.disconnect(c.id); } }],
      [2, () => { if (board.connections.length) { const c = this.dice.pick(board.connections); this.log(`${who} labels connector ${c.id}`); editor.updateConnection(c.id, 'label', `label ${uid()}`); } }],
      [2, () => { const name = this.nameFor(i); this.log(`${who} renames to ${name}`); editor.rename(pid, name); }],
      [4, () => { const icon = this.dice.pick(SOME_ICONS); this.log(`${who} picks ${icon}`); editor.setIcon(pid, icon); }],
      [2, () => { if (editor.canUndo) { this.log(`${who} undoes`); void editor.reverse('undo'); } }],
      [2, () => { this.log(`${who} saves`); void editor.save(); }],
      [2, () => { const up = !snap.connected; this.log(`${who} goes ${up ? 'online' : 'offline'}`); editor.setConnected(up); }],
      [2, () => { if (snap.status === 'error' || snap.conflict) this.reload(i, 'action'); }],
      [2, () => this.log(`${who} waits`)],
    ];
    let roll = this.dice.int(actions.reduce((sum, [weight]) => sum + weight, 0));
    for (const [weight, run] of actions) { if (roll < weight) return run(); roll -= weight; }
  }
  nameFor = (i: number) => `${this.dice.pick(NAMES)} ${i}`;
  /** The person gives up their draft and opens the board again. */
  reload(i: number, why: keyof Reloads) {
    this.log(`editor ${i} reloads the board and loses its draft (${why})`);
    this.editors[i].dispose(); this.editors[i] = this.newEditor(i); this.lastStatus[i] = undefined; this.reloads[why]++;
  }

  /** The agent reads the board and writes one change, or loses it to the disk. */
  async agent() {
    const kind = this.dice.pick(['create', 'edit', 'delete', 'reparent', 'connect'] as const), id = `agent-${++this.counter}`;
    const pick = <T,>(items: T[]) => items.length ? this.dice.pick(items) : undefined;
    try {
      const result = { wrote: false };
      await this.store.changeAgent(AGENT.id, async board => {
        const builder = new Editor(board, async () => board), now = builder.getSnapshot().board;
        const object = pick(now.objects), container = pick(now.objects.filter(o => CONTAINER_TYPES.includes(o.type)));
        if (kind === 'create') builder.add(newObject(now, id, 'note', { x: 10, y: 10, text: `agent note ${id}`, parent: container && this.dice.chance(0.5) ? container.id : null }));
        else if (kind === 'edit' && object) builder.update(object.id, 'text', `agent text ${id}`);
        else if (kind === 'delete' && object) builder.remove(object.id);
        else if (kind === 'reparent' && object) builder.reparent(object.id, container?.id ?? null);
        else if (kind === 'connect') { const other = pick(now.objects); if (object && other && other !== object) builder.connect(object.id, other.id); }
        const commands = diff(board, builder.getSnapshot().board); builder.dispose();
        result.wrote = commands.length > 0;
        return { result: undefined, ...(commands.length ? { request: { id: `agent-request-${id}`, commands }, profile: AGENT.profile } : {}) };
      });
      this.log(result.wrote ? `agent ${kind}` : `agent ${kind} has nothing to change`);
      if (result.wrote) this.announce();
    } catch (cause) { this.log(`agent ${kind} failed: ${(cause as Error).message.split(':')[0]}`); }
  }

  check(after: string) {
    try {
      checkBoardRules(this.store.read(), this.disk.text);
      this.editors.forEach((e, i) => {
        try { checkShownBoard(e.getSnapshot().board); } catch (cause) { throw new OrphanShown(`editor ${i} shows a broken board. ${(cause as Error).message}`); }
      });
    }
    catch (cause) { throw new (cause instanceof OrphanShown ? OrphanShown : Error)(`after ${after}: ${(cause as Error).message}`, { cause }); }
  }

  async step() {
    const roll = this.dice.next();
    if (roll < 0.35) await this.deliver();
    else if (roll < 0.75) this.act(this.dice.int(this.editors.length));
    else if (roll < 0.8) await this.agent();
    else { this.log('time passes'); await vi.advanceTimersByTimeAsync(600); }
    await settle();
  }

  /** The network and disk recover; everyone gets what the host has, and what is left unsaved either saves or shows an error. */
  async settleDown() {
    this.log('--- the network and disk recover ---');
    this.disk.rate = 0; this.loss = 0;
    const everyoneAgrees = () => this.editors.every(e => compact(e.getSnapshot().board) === compact(this.store.read()));
    for (let round = 0; round < 40; round++) {
      let progressed = false;
      while (this.queue.length || this.late.length) {
        progressed = true;
        if (this.late.length) { const [{ editor, request }] = this.late.splice(0, 1); await this.serve(editor, request).then(() => undefined, () => undefined); }
        else await this.deliver();
        await settle();
      }
      for (let i = 0; i < this.editors.length; i++) {
        const e = this.editors[i];
        e.setConnected(true); e.receive(this.store.read());
        const snap = e.getSnapshot();
        // A conflict, or a refusal of the content itself, cannot be fixed by resending: the person reloads. Anything else must save on its own.
        const status = this.lastStatus[i];
        if (snap.conflict) { this.reload(i, 'conflict'); continue; }
        if (snap.status === 'error' && status !== undefined && status >= 400 && status < 500) { this.reload(i, 'rejected'); continue; }
        void e.save(); await settle();
        if (this.queue.length) progressed = true;
      }
      await vi.advanceTimersByTimeAsync(600); await settle();
      this.check(`settling round ${round}`);
      if (!progressed && !this.queue.length && everyoneAgrees() && this.editors.every(e => !e.hasUnsaved())) return;
    }
    const stuck = this.editors.map((e, i) => `editor ${i}: ${e.getSnapshot().status}${e.hasUnsaved() ? ', unsaved' : ''}${compact(e.getSnapshot().board) === compact(this.store.read()) ? '' : ', differs from the host'}`);
    throw new Error(`The editors did not settle on the host's board:\n${stuck.join('\n')}`);
  }

  /** The saved board with its random ids named, so two runs of one seed can be compared byte for byte. */
  digest(): string {
    const board = this.store.read();
    return serializeBoard(board).split(board.id).join('BOARD').split(board.ownerId).join('HOST').split(board.title).join('TITLE');
  }
  async finish() { for (const e of this.editors) e.dispose(); await cleanup(this.folder); }
}

/** Runs one seeded simulation. Fails with the seed, how to replay it, and the steps taken. */
export async function simulate(seed: number, steps: number, { peers = 3, orphans = 'fail' }: Options = {}): Promise<Outcome> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  let n = 0; const ids = random(seed ^ 0x51ED270B);
  const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation((() => `00000000-0000-4000-8000-${(++n).toString(16).padStart(4, '0')}${ids.int(65536).toString(16).padStart(4, '0')}0000`.slice(0, 36)) as typeof crypto.randomUUID);
  const sim = new Simulation(seed, peers);
  let done = 0;
  try {
    await sim.start();
    for (; done < steps; done++) { await sim.step(); sim.check(`step ${done + 1}`); }
    await sim.settleDown();
    return { seed, steps, trace: sim.trace, digest: sim.digest(), diskFailures: sim.disk.failures, reloads: sim.reloads, knownOrphan: false };
  } catch (cause) {
    if (cause instanceof OrphanShown && orphans === 'tag') return { seed, steps, trace: sim.trace, digest: sim.digest(), diskFailures: sim.disk.failures, reloads: sim.reloads, knownOrphan: true };
    const tail = sim.trace.slice(-30).map(line => `  ${line}`).join('\n');
    throw new Error(`Simulation failed.\nReplay: FRAMES_SIM_SEED=${seed} FRAMES_SIM_STEPS=${steps} npx vitest run tests/simulation.test.ts\n${(cause as Error).message}\nLast steps (of ${sim.trace.length}):\n${tail}`, { cause });
  } finally { uuid.mockRestore(); await sim.finish(); vi.useRealTimers(); }
}
