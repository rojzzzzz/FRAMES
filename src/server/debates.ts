import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { objectName, type Board, type CreatedMessage } from '../domain/board.ts';
import { castVote, endVote, finishTurn, newDebate, parseDebateRequest, startTurn, stopDebate, tally, toneAsked, turnLimit, type Debate, type DebateView, type Side, type Tone, type Turn } from '../domain/debate.ts';
import { nameKey } from '../domain/participants.ts';
import { parseTurn } from '../domain/debate-turn.ts';
import type { Requester } from '../domain/connectors.ts';
import { isRecord } from '../domain/validation.ts';
import { agentId } from './agent.ts';
import type { AgentOutcome } from './agent-sessions.ts';
import { composeTurn, debatePrefix, sectionCommand, sectionIdOf } from './debate-board.ts';
import { debateRecordName } from './debate-record.ts';
import type { DebatePayload } from './debate-prompt.ts';
import { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';
import type { ProjectStore } from './store.ts';

/** What the debates need of the agents: one turn the host starts, and what that turn is doing now. */
export interface TurnRunner {
  /** The names of the agents that can take part. */
  agents(): readonly string[];
  turn(name: string, input: { id: string; payload: unknown; objectId: string | null; requester: Requester }): Promise<AgentOutcome>;
  activity(id: string): string | undefined;
}

export type Refusal = { status: number; error: string };

const shortOf = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text).replace(/[[\]()]/g, '');
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * The host's debates. A debate is a record kept beside `board.json` (`.frames/debates`): who asked, whose turn it is, what each turn
 * posted, the votes and the result. The host starts every turn and writes it down before the agent is asked, so no restart, retry or
 * duplicate request can take more turns than the debate has. Everything agents post goes on the board as ordinary objects.
 */
export class Debates {
  /** Changes whenever any debate does, so a browser knows when to ask again. */
  version = 0;
  private readonly debates = new Map<string, Debate>();
  private readonly folder: string;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly working = new Set<Promise<unknown>>();

  constructor(private readonly store: ProjectStore, private readonly runner: TurnRunner, private readonly log = new HostLog()) {
    this.folder = join(store.project, '.frames', 'debates');
    let files: string[];
    try {
      mkdirSync(this.folder, { recursive: true });
      files = readdirSync(this.folder).filter(file => file.endsWith('.json'));
    } catch (error) { this.log.error('opening the debates', error); return; }
    for (const name of files) {
      try {
        const saved: unknown = JSON.parse(readFileSync(join(this.folder, name), 'utf8'));
        if (isRecord(saved) && saved['version'] === 1 && typeof saved['id'] === 'string' && Array.isArray(saved['turns']) && Array.isArray(saved['posts'])
          // The name covers the board, so a record another board left in this folder is not shown on this one.
          && name === basename(this.fileOf(saved['id']))) {
          this.debates.set(saved['id'], saved as unknown as Debate);
        }
      } catch (error) { this.log.error(`reading the debate ${name}`, error); }
    }
  }

  private fileOf = (id: string) => join(this.folder, debateRecordName(this.store.boardId, id));
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const operation = this.chain.then(run);
    this.chain = operation.catch(() => { /* The caller sees the error; this only orders the next change. */ });
    return operation;
  }
  private publish(debate: Debate) {
    this.debates.set(debate.id, debate);
    this.version++;
    this.store.news.changed();
  }

  private async save(debate: Debate) {
    await mkdir(this.folder, { recursive: true });
    await writeFileAtomic(this.fileOf(debate.id), JSON.stringify(debate));
    this.publish(debate);
  }
  /** Changes one debate, saved before anything else happens to it. A change that returns the same debate saves nothing. */
  private change(id: string, edit: (debate: Debate) => Debate, stopOnFailure = false): Promise<Debate | undefined> {
    return this.serial(async () => {
      const current = this.debates.get(id);
      if (!current) return undefined;
      const next = edit(current);
      if (next !== current) {
        try { await this.save(next); }
        catch (error) {
          // A disk failure must not keep an agent taking turns after the asker stopped it.
          if (stopOnFailure) this.publish(next);
          throw error;
        }
      }
      return next;
    });
  }
  private track(work: Promise<unknown>) {
    const tracked = work.catch((error: unknown) => { this.log.error('running a debate', error, { opaque: true }); }).finally(() => this.working.delete(tracked));
    this.working.add(tracked);
  }
  async idle(): Promise<void> {
    while (this.working.size) await Promise.all([...this.working]);
    await this.chain;
  }
  /** Whether a debate is still taking turns. */
  busy() { return this.working.size > 0; }
  has(id: string) { return this.debates.has(id); }
  /** Keep an original participant available to attribute their ballot or request. */
  keepsParticipant(id: string): boolean {
    for (const debate of this.debates.values()) {
      if (debate.askerId === id || (isRecord(debate.votes) && Object.hasOwn(debate.votes, id))) return true;
    }
    return false;
  }

  /** Debate requests are identified by their text, whether or not the caller supplied mention IDs. */
  *requestsIn(board: Board, messages: readonly CreatedMessage[]) {
    const agents = this.runner.agents().flatMap(name => board.participants[agentId(board.id, name)] ?? []);
    for (const { discussionId, message } of messages) {
      if (board.participants[message.authorId]?.kind !== 'human') continue;
      const request = parseDebateRequest(message.text, agents);
      if (request) yield { discussionId, message, request };
    }
  }

  /** Starts debates from saved messages and returns their saves, keyed by the message IDs claimed by debates. */
  dispatch(board: Board, messages: readonly CreatedMessage[]): Map<string, Promise<unknown>> {
    const taken = new Map<string, Promise<unknown>>();
    for (const { discussionId, message, request } of this.requestsIn(board, messages)) {
      const debate = newDebate({ id: message.id, discussionId, askerId: message.authorId, question: request.question, agents: request.agentIds,
        startedAt: new Date().toISOString(), sectionId: sectionIdOf(message.id), fixedTone: toneAsked(request.question) });
      const opening = this.open({ ...debate, title: shortOf(request.question, 60) });
      taken.set(message.id, opening);
      this.track(opening);
    }
    return taken;
  }

  /**
   * Starts the debate a person asked `agent` for in ordinary words. The debate is the message's own, as for the typed form, so a message
   * starts one at most: asking again, from this agent or another, or after a restart, gets that debate back and starts nothing.
   */
  async startFor(board: Board, input: { discussionId: string; message: { id: string; authorId: string }; agent: string; question: string; opponent?: string | undefined; tone?: Tone | undefined }):
    Promise<{ problem: string; path?: string } | { debate: Debate; started: boolean }> {
    const existing = this.debates.get(input.message.id);
    if (existing) return { debate: existing, started: false };
    const names = this.runner.agents(), caller = names.find(name => nameKey(name) === nameKey(input.agent));
    if (!caller) return { problem: 'Only a connected agent can start a debate.' };
    const boardName = (name: string) => board.participants[agentId(board.id, name)]?.name ?? name;
    const others = names.filter(name => name !== caller), list = others.map(boardName).join(' or ');
    let second: string | undefined = caller;
    if (input.opponent) {
      const opponent = nameKey(input.opponent);
      const asked = names.find(name => nameKey(boardName(name)) === opponent) ?? names.find(name => nameKey(name) === opponent);
      if (!asked) return { problem: `No connected agent is named ${input.opponent}. ${others.length ? `Name the opponent: ${list}.` : 'You are the only agent connected, so leave the opponent out and argue both sides.'}`, path: 'arguments/opponent' };
      if (asked === caller && others.length) return { problem: `Name another agent as the opponent: ${list}.`, path: 'arguments/opponent' };
      second = asked;
    } else if (others.length === 1) second = others[0];
    else if (others.length > 1) return { problem: `Name the opponent: ${list}.`, path: 'arguments/opponent' };
    const agents = [caller, second!].map(name => agentId(board.id, name)) as [string, string];
    const away = [...new Set(agents)].find(participant => !board.participants[participant]);
    if (away) return { problem: `${names.find(name => agentId(board.id, name) === away)} has not joined the board yet. Try again in a moment.` };
    const debate = newDebate({ id: input.message.id, discussionId: input.discussionId, askerId: input.message.authorId, question: input.question, agents,
      startedAt: new Date().toISOString(), sectionId: sectionIdOf(input.message.id), fixedTone: input.tone ?? toneAsked(input.question), ...(input.tone ? { asked: input.tone } : {}) });
    return this.open({ ...debate, title: shortOf(input.question, 60) });
  }

  /** Picks up debates a stopped host left running: a turn it never saw end is over, and the next one may start. */
  resume() {
    for (const debate of [...this.debates.values()]) {
      // A debate this host is already running (agents are connected again whenever settings are saved) is not one a restart left behind.
      if (debate.status !== 'running' || this.looping.has(debate.id)) continue;
      this.track((async () => {
        const interrupted = debate.turns.find(turn => turn.status === 'running');
        if (interrupted) {
          await this.change(debate.id, current => finishTurn(current, interrupted.n, { ok: false, reason: `FRAMES restarted during ${this.nameOf(current, interrupted.side)}’s turn ${Math.floor(interrupted.n / 2) + 1}. What was posted stays.` }));
          return;
        }
        await this.begin(debate.id);
      })());
    }
  }

  private nameOf(debate: Debate, side: Side) { return this.store.peek().participants[debate.agents[side]]?.name ?? 'The agent'; }

  /** Debates whose turns this process is taking right now. */
  private readonly looping = new Set<string>();

  private open(debate: Debate) {
    return this.store.serialize(() => this.serial(async () => {
      const existing = this.debates.get(debate.id);
      if (existing) return { debate: existing, started: false };
      // An identity merge queued before this debate may already have reassigned the discussion.
      const message = this.store.peek().discussions.find(item => item.id === debate.discussionId)?.messages.find(item => item.id === debate.id);
      if (!message) throw new Error('The debate request is no longer on the board.');
      const current = { ...debate, askerId: message.authorId };
      await this.save(current);
      this.track(this.begin(debate.id));
      return { debate: current, started: true };
    }));
  }

  /** Makes sure the section is on the board, then takes the debate's turns one after another. */
  private async begin(id: string) {
    if (this.looping.has(id)) return;
    this.looping.add(id);
    try { await this.loop(id); } finally { this.looping.delete(id); }
  }

  private async loop(id: string) {
    const debate = this.debates.get(id)!;
    try {
      await this.store.changeAgent(debate.agents[0], async board => {
        if (board.objects.some(object => object.id === debate.sectionId)) return { result: undefined };
        const prefix = debatePrefix(debate.id);
        return { result: undefined, request: { id: `${prefix}-start`, taskId: prefix, commands: [
          sectionCommand(board, debate),
          { type: 'reply' as const, discussionId: debate.discussionId, message: { id: `${prefix}-start`, text: `Started a debate: [${shortOf(debate.title, 60)}](frames:${debate.sectionId})`, mentions: [] } },
        ] } };
      });
    } catch (error) {
      this.log.error('starting a debate', error, { opaque: true });
      await this.change(id, current => ({ ...current, status: 'closed', closed: 'stopped' }));
      return;
    }
    for (;;) {
      let started: { debate: Debate; turn: Turn } | undefined;
      await this.change(id, current => {
        const result = startTurn(current, new Date().toISOString());
        if ('problem' in result) return current;
        started = result;
        return result.debate;
      });
      if (!started) return;
      await this.takeTurn(id, started.turn);
    }
  }

  private payload(debate: Debate, turn: Turn, board: Board, agent: string): DebatePayload {
    const mine = turn.side;
    return { debate: {
      id: debate.id, turn: turn.n, of: debate.tone ? turnLimit(debate) : null, tone: debate.tone ?? null, asked: debate.asked ?? toneAsked(debate.question) ?? null,
      question: debate.question, asker: board.participants[debate.askerId]?.name ?? 'Someone', agent,
      sides: debate.labels ? { yours: debate.labels[mine], theirs: debate.labels[mine === 0 ? 1 : 0] } : null,
      alone: debate.agents[0] === debate.agents[1],
      posts: debate.posts.filter(post => post.kind !== 'sticker').map(post => ({
        ref: post.ref, from: post.side === mine ? 'yours' as const : 'theirs' as const, kind: post.kind, text: post.text,
        ...(post.sources?.length ? { sources: post.sources.map(source => `${source.label} (${source.objectId})`) } : {}) })),
      board: board.title,
    } };
  }

  private async takeTurn(id: string, turn: Turn) {
    const debate = this.debates.get(id)!, board = this.store.peek();
    const participantId = debate.agents[turn.side];
    const agent = board.participants[participantId];
    if (!agent) { await this.halt(id, turn, 'The agent is no longer on the board.'); return; }
    const name = this.runner.agents().find(candidate => agentId(board.id, candidate) === participantId);
    if (!name) { await this.halt(id, turn, `${agent.name} is no longer enabled.`); return; }
    const outcome = await this.runner.turn(name, { id: `${debate.id}-t${turn.n}`, payload: this.payload(debate, turn, board, agent.name), objectId: debate.sectionId,
      requester: debate.askerId === this.store.ownerId ? 'host' : 'guest' });
    await this.settle(id, turn, agent.name, outcome);
  }

  private halt(id: string, turn: Turn, detail: string) {
    return this.change(id, current => {
      const name = this.nameOf(current, turn.side);
      return finishTurn(current, turn.n, { ok: false, reason: `The debate stopped at ${name}’s turn ${Math.floor(turn.n / 2) + 1}. ${detail}` });
    });
  }

  private async settle(id: string, turn: Turn, name: string, outcome: AgentOutcome) {
    // The asker may have stopped the debate while the agent worked: what it made is not posted.
    if (this.debates.get(id)?.status === 'closed') return;
    if (outcome.status !== 'completed') { await this.halt(id, turn, outcome.explanation.trim().replace(/[^.!?]$/, '$&.')); return; }
    const reading = parseTurn(outcome.explanation, this.debates.get(id)!.tone ?? undefined, turn.n);
    if (!reading.ok) { await this.halt(id, turn, `${name} ${reading.reason}.`); return; }
    try {
      const placed = await this.store.changeAgent(this.debates.get(id)!.agents[turn.side], async board => {
        const current = this.debates.get(id)!;
        if (current.status === 'closed') return { result: 'closed' as const };
        const fallback: [string, string] = current.agents[0] === current.agents[1] ? ['First side', 'Second side'] : [this.nameOf(current, 0), this.nameOf(current, 1)];
        const composed = await composeTurn({ board, debate: current, turn, posts: reading, labels: reading.sides ?? fallback,
          addAsset: (svg, assetName) => this.store.addAsset(Buffer.from(svg), 'image/svg+xml', assetName) });
        if (composed.problem) return { result: 'section' as const };
        if (!composed.commands.some(command => command.type === 'create')) return { result: 'empty' as const };
        // The record of what is about to be posted is saved first, so a stop here still knows every object the turn made.
        // Only what the turn adds is merged onto the record as it is now, so a stop or vote that landed meanwhile is kept.
        const stop = { closed: false };
        await this.serial(async () => {
          const now = this.debates.get(id)!;
          if (now.status === 'closed') { stop.closed = true; return; }
          const { posts, layout, labels, title } = composed.debate;
          await this.save({ ...now, posts, layout, labels, title });
        });
        if (stop.closed) return { result: 'closed' as const };
        return { result: 'posted' as const, request: { id: `${debatePrefix(id)}-t${turn.n}`, taskId: debatePrefix(id), commands: composed.commands } };
      });
      if (placed === 'closed') return;
      if (placed === 'section') { await this.halt(id, turn, 'The section of this debate was removed from the board.'); return; }
      if (placed === 'empty') { await this.halt(id, turn, `${name} posted nothing that fits the board.`); return; }
    } catch (error) {
      this.log.error('placing a turn of a debate', error, { opaque: true });
      await this.halt(id, turn, `${name}’s turn could not be placed on the board.`);
      return;
    }
    await this.change(id, current => finishTurn(current, turn.n, { ok: true, tone: reading.tone }));
  }

  /** Records a vote of `participantId`, who must have joined the board. */
  async vote(id: string, participantId: string, side: unknown): Promise<DebateView | Refusal> {
    if (side !== 0 && side !== 1) return { status: 400, error: 'Choose a side to vote for.' };
    return this.store.serialize(async () => {
      if (!Object.hasOwn(this.store.participants, participantId)) return { status: 403, error: 'Join the board to vote.' };
      try {
        return await this.decide(id, current => castVote(current, participantId, side), { 'not-voting': 'Voting is not open.' });
      } catch (error) {
        this.log.error('saving a debate vote', error);
        return { status: 503, error: 'FRAMES could not save your vote. Try again.' };
      }
    });
  }
  /** The asker ends the vote; a joke's winner gets the board's confetti. */
  async end(id: string, participantId: string): Promise<DebateView | Refusal> {
    const answer = await this.decide(id, current => endVote(current, participantId), { 'not-asker': 'Only the person who asked can end the vote.', 'not-voting': 'The vote cannot end yet.', closed: 'This debate is over.' });
    const debate = this.debates.get(id);
    if (!('error' in answer) && debate?.tone === 'joke' && debate.result?.winner != null) {
      this.store.effects.play('confetti', this.store.participants[debate.askerId]?.name ?? 'Someone', objectNameOf(this.store.peek(), debate.sectionId, debate.title), undefined, `debate-${id}`);
    }
    return answer;
  }
  async stop(id: string, participantId: string): Promise<DebateView | Refusal> {
    try {
      return await this.decide(id, current => stopDebate(current, participantId), { 'not-asker': 'Only the person who asked can stop the debate.', closed: 'This debate is over.' }, true);
    } catch (error) {
      this.log.error('saving a debate stop', error);
      return { status: 503, error: 'The debate stopped, but FRAMES could not save that it stopped.' };
    }
  }
  private async decide<P extends string>(id: string, edit: (debate: Debate) => Debate | { problem: P }, words: Partial<Record<P, string>>, stopOnFailure = false): Promise<DebateView | Refusal> {
    let refused: P | undefined;
    const next = await this.change(id, current => {
      const result = edit(current);
      if ('problem' in result) { refused = result.problem; return current; }
      return result;
    }, stopOnFailure);
    if (!next) return { status: 404, error: 'There is no such debate.' };
    if (refused !== undefined) return { status: refused === 'not-asker' ? 403 : 409, error: words[refused] ?? 'Not allowed.' };
    return this.view(next);
  }

  /** What changes whenever an agent's activity does: the browser asks again when it differs. */
  signature(): string {
    return `${this.version}.${hashOf([...this.debates.values()].map(debate => this.running(debate)?.activity ?? '').join('|')).slice(0, 8)}`;
  }
  private running(debate: Debate): DebateView['running'] {
    const turn = debate.turns.find(item => item.status === 'running');
    if (!turn || debate.status !== 'running') return null;
    return { side: turn.side, activity: this.runner.activity(`${debate.id}-t${turn.n}`) ?? 'Thinking…' };
  }
  private view(debate: Debate): DebateView {
    return {
      id: debate.id, askerId: debate.askerId, question: debate.question, title: debate.title, sectionId: debate.sectionId, agents: debate.agents, labels: debate.labels ?? null,
      tone: debate.tone ?? null, status: debate.status, closed: debate.closed ?? null, halted: debate.halted ?? null, result: debate.result ?? null,
      votes: debate.votes, counts: tally(debate), turns: { done: debate.turns.filter(turn => turn.status === 'done').length, of: debate.tone ? turnLimit(debate) : null },
      running: this.running(debate),
      posts: debate.posts.map(post => ({
        id: post.id, ref: post.ref, kind: post.kind, side: post.side, column: post.column,
        to: post.to ?? null, sources: post.sources ?? [], fair: post.fair ?? null, text: post.text,
      })),
    };
  }
  views(): DebateView[] { return [...this.debates.values()].map(debate => this.view(debate)); }
}
const objectNameOf = (board: Board, id: string, fallback: string) => {
  const object = board.objects.find(item => item.id === id);
  return object ? objectName(board, object) : fallback;
};
