import { mentionsIn, nameKey, sameName } from '../domain/participants.ts';
import { iconAssetId, isAgentIcon } from '../domain/participant-icons.ts';
import type { Board, ChangeRequest, CreatedMessage, Discussion, Message } from '../domain/board.ts';
import { createHash } from 'node:crypto';
import { MAX_MESSAGE_LENGTH, canonicalJson } from '../domain/board.ts';
import { agentTasks, type AgentTaskProgress, type AgentTaskStatus } from '../domain/agent-task.ts';
import { recoveredProgress, type TaskRecord } from '../domain/agent-task-recovery.ts';
import { agentChain, agentMentions, MAX_AGENT_HOPS } from '../domain/agent-mentions.ts';
import { agentId, agentIdentity, agentProfile, callAgentTool, type AgentReply, type OfferReplies } from './agent.ts';
import type { StartDebate } from './agent-debate.ts';
import { idPattern, isRecord as record } from '../domain/validation.ts';
import { mentionPayload } from './mention-context.ts';
import type { BeforeSave, ProjectStore } from './store.ts';
import type { AgentSettingsControl } from './agent-settings.ts';
import type { ConnectorUse, Requester } from '../domain/connectors.ts';
import { HostLog } from './host-log.ts';
import { RunRecords, type Run, type RunLog } from './run-records.ts';
import { addedObject, boardActivity, stepObject } from './agent-activity.ts';
import { BadgeTracks, type Badge } from './agent-badges.ts';
import { TaskJournal } from './task-journal.ts';
import { Debates } from './debates.ts';

export type AgentOutcome =
  | { status: 'completed' | 'interrupted'; explanation: string }
  | { status: 'failed'; code: string; explanation: string };

export type AgentPeer = { name: string; imageGeneration: boolean };

type TaskContext = {
  requestId: string;
  taskId: string;
  call(tool: string, args: Record<string, unknown>): Promise<AgentReply>;
  /** Where the adapter reports what the agent did, for this task's run record. Absent when nothing records. */
  run?: RunLog;
  /** Who asked: the host, or a guest of the Share link. A request started by an agent counts as whoever started its chain. */
  requester?: Requester;
  /** Whether this request may search the web and open pages. Left out, only the host's own requests may. */
  web?: boolean;
  /** What this request may use outside the board. Absent while the agent's connectors are off, when the run stays as lean as ever. */
  connectors?: ConnectorUse;
  /** The other enabled agents at the start of this mention. */
  peers?: readonly AgentPeer[];
  /** The mentionable name on this board, which can include a suffix if the chosen name was taken. */
  nameOnBoard?: (name: string) => string;
};

export interface AgentSession {
  run(payload: unknown, context: TaskContext): Promise<AgentOutcome>;
}

export interface AgentAdapter {
  /** Agents collaborators can address as `@Name`. A saved mention of one starts its task. */
  readonly agents?: readonly string[];
  /** Whether this product can generate photos and illustrations in a mention. */
  readonly imageGeneration?: boolean;
  open(binding: { boardId: string; agentId: string; name: string }): Promise<AgentSession>;
  /** The logo of the product behind the agent named `name`, if it has one; agents without one take a human icon. */
  agentIcon?(name: string): string | undefined;
  /** Which agents are enabled, under what names and models, when the host chooses them in the browser. */
  readonly settings?: AgentSettingsControl;
}

/** One adapter that serves each named agent with its own adapter, so collaborators can mention any of them. */
export function connectAgents(adapters: Record<string, AgentAdapter>): AgentAdapter {
  const byName = new Map(Object.entries(adapters).map(([name, adapter]) => [nameKey(name), adapter]));
  return {
    agents: Object.keys(adapters),
    async open(binding) {
      const adapter = byName.get(nameKey(binding.name));
      if (!adapter) throw new Error(`No agent named ${binding.name} is connected.`);
      return adapter.open(binding);
    },
  };
}

/** A request to start an agent task for a saved message. */
export type TaskRequest = { discussionId: string; requestId: string; payload: unknown };

/** What the journal keeps of a request. */
type Accepted = {
  progress: AgentTaskProgress;
  discussionId: string;
  objectId: string | null;
  fingerprint: string;
  requester: Requester;
  acceptedAt: string;
  startedAt?: string;
};

type Dispatch = Accepted & {
  record: Run;
  /** Quick replies the agent offered for its answer. */
  suggestions?: string[];
  /** An unsaved debate needs an answer even if the agent ignores the tool error. */
  debateFailure?: Extract<AgentOutcome, { status: 'failed' }>;
  /** The agent's run has returned: options offered from here on would miss the saved answer. */
  ended?: true;
  /** A turn the host started for a debate: it answers no message and leaves no journal record, since the debate record says what became of it. */
  turn?: true;
};

/** Argument values stay out of the record, including nested content and paths. */
function argumentShape(args: unknown) {
  return Object.fromEntries(Object.entries(record(args) ? args : {}).map(([key, value]) => [key,
    value === null ? { type: 'null' }
      : Array.isArray(value) ? { type: 'array', length: value.length }
      : typeof value === 'string' ? { type: 'string', length: value.length }
      : record(value) ? { type: 'object', length: Object.keys(value).length }
      : { type: typeof value },
  ]));
}

/** Sizes, argument shapes and errors, never argument values or successful results. */
function measure(call: unknown, reply: AgentReply, ms: number) {
  const { tool, arguments: args } = record(call) ? call : {} as Record<string, unknown>;
  const error = record(reply.body) && record(reply.body['error']) ? reply.body['error'] : {};
  return {
    tool: typeof tool === 'string' ? tool : 'unknown', argChars: JSON.stringify(args ?? {}).length, resultChars: JSON.stringify(reply.body).length,
    argumentShape: argumentShape(args),
    status: reply.status, ...(typeof error['code'] === 'string' ? { errorCode: error['code'] } : {}),
    ...(typeof error['message'] === 'string' ? { errorMessage: error['message'] } : {}), latencyMs: Math.round(ms),
  };
}
const fault = (status: number, code: string, message: string): AgentReply => ({ status, body: { error: { code, message } } });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fingerprint = (payload: unknown) => hash(canonicalJson(payload));
const runtimeFailure: AgentOutcome = { status: 'failed', code: 'runtime_error', explanation: 'The agent runtime failed.' };
/** Stands in for a mention payload FRAMES could not build, so the task fails in the discussion instead of vanishing. */
const unreadableContext = Symbol('unreadable mention context');
const contextFailure: AgentOutcome = { status: 'failed', code: 'context_unavailable', explanation: 'FRAMES could not gather the board context for this request.' };

/** How long a failed or interrupted task stays on the list browsers show. */
const RECENT_FAILURE_MS = 60 * 60_000;
const MAX_LISTED_RUNS = 40;

/** One host owns one board. Each binding has one adapter session and its own serial queue. */
export class AgentSessions {
  private readonly requests = new Map<string, Dispatch>();
  private readonly sessions = new Map<string, { session?: Promise<AgentSession> | undefined; tail: Promise<void> }>();
  /** The run each agent is working on now: its board tool calls arrive over HTTP, tagged with the agent's name only. */
  private readonly working = new Map<string, Run>();
  private readonly badges = new BadgeTracks();
  /** Run records being written, one after another. Never rejects; a task does not wait for it. */
  private writes: Promise<void> = Promise.resolve();
  /** Tasks an earlier host accepted and never saw end. They are never run again; what became of them is all this host reports. */
  private readonly recovered = new Map<string, { progress: AgentTaskProgress; record: TaskRecord }>();

  /** The debates people asked agents for. The host starts every turn of them itself, so they never use the agent-to-agent hand-off. */
  readonly debates: Debates;

  constructor(
    private readonly store: ProjectStore, private readonly adapter: AgentAdapter, private readonly log = new HostLog(),
    private readonly runs = new RunRecords(store.project, { log }),
    private readonly journal = new TaskJournal(store.project, log),
  ) {
    this.debates = new Debates(store, { agents: () => this.adapter.agents ?? [], turn: (name, input) => this.turn(name, input), activity: id => this.activity(id) }, log);
    this.recoverTasks();
  }

  /** Reads what the last host left in the journal and settles each task from the board: answered, interrupted, or never started. */
  private recoverTasks() {
    const board = this.store.read(), saved = agentTasks(board);
    const messages = new Set(board.discussions.flatMap(discussion => discussion.messages.map(message => message.id)));
    for (const record of this.journal.read()) {
      // A request is recorded as queued before the save that asks it: without its message, that save never happened or the message was
      // deleted, and nothing ran. A debate has its own record, which says what became of it. An agent that had started may still be
      // running, so its record always stays.
      const settledElsewhere = record.status === 'queued' && (!messages.has(record.requestId) || this.debates.has(record.requestId));
      // A successful retry may have saved the debate just before the host could clear the earlier tool error.
      if (record.status === 'active' && this.debates.has(record.requestId)) delete record.error;
      const progress = settledElsewhere ? undefined : recoveredProgress(record, saved.get(record.requestId));
      if (!progress) { void this.journal.remove(record.requestId); continue; }
      const settled: TaskRecord = { ...record, status: progress.status, ...(progress.error ? { error: progress.error } : {}) };
      this.recovered.set(record.requestId, { progress, record: settled });
      if (settled.status !== record.status) void this.journal.save(settled);
    }
  }

  private recordOf({ progress, discussionId, objectId, fingerprint, requester, acceptedAt, startedAt }: Accepted): TaskRecord {
    const { requestId, taskId, agentId, agentName, status, error } = progress;
    return { version: 1, requestId, taskId, agentId, agentName, discussionId, objectId, fingerprint, requester, status, acceptedAt,
      ...(startedAt ? { startedAt } : {}), ...(error ? { error } : {}) };
  }

  /** Runs a board tool call from the agent named `name`, adding it to the record of the task that agent is working on. */
  async call(name: string, call: unknown): Promise<AgentReply> {
    const started = performance.now();
    const current = this.working.get(agentId(this.store.boardId, name));
    const taskId = record(call) ? call['taskId'] ?? (record(call['arguments']) ? call['arguments']['taskId'] : undefined) : undefined;
    // An agent process an earlier host started may still be running; it cannot add to a task that host's restart ended.
    if (typeof taskId === 'string' && this.recovered.has(taskId)) return fault(409, 'task_finished', 'This agent task has ended.');
    const running = current && this.requests.get(current.taskId);
    const progress = running?.progress;
    // What this call changes about the agent's current run, unless it is a late call from an earlier one.
    const step = progress?.status === 'active' && (taskId === undefined || taskId === progress.taskId) ? { progress, ended: running!.ended } : undefined;
    let target: string | null | undefined;
    if (step) {
      const board = this.store.peek();
      step.progress.activity = boardActivity(board, call);
      target = stepObject(board, call);
      if (!step.ended && target !== undefined) this.badges.move(step.progress.agentId, target);
      this.store.news.changed();
    }
    const offer: OfferReplies = (offered, options) => {
      const dispatch = current && offered === current.taskId ? this.requests.get(offered) : undefined;
      if (dispatch?.progress.status !== 'active' || dispatch.ended) return false;
      dispatch.suggestions = options;
      return true;
    };
    const startDebate: StartDebate = async (offered, ask) => {
      const refused = (message: string, status = 403, code = 'debate_refused') => ({ refused: { status, code, message } });
      const dispatch = current && offered === current.taskId ? this.requests.get(offered) : undefined;
      if (dispatch?.progress.status !== 'active' || dispatch.ended) return refused('Start a debate only while answering a person’s message. Send that message’s taskId.');
      if (dispatch.turn) return refused('An agent cannot start a debate from inside a debate turn.');
      const board = this.store.peek();
      const message = board.discussions.find(item => item.id === dispatch.discussionId)?.messages.find(item => item.id === offered);
      if (!message || board.participants[message.authorId]?.kind !== 'human') return refused('Start a debate only for a person’s message, not for one from another agent.');
      let started;
      try {
        started = await this.debates.startFor(board, { discussionId: dispatch.discussionId, message, agent: name, ...ask });
      } catch (error) {
        this.log.error('saving an agent’s debate', error);
        const message = 'FRAMES could not save the debate. It did not start.';
        dispatch.debateFailure = { status: 'failed', code: 'debate_save_failed', explanation: message };
        await this.journal.save({ ...this.recordOf(dispatch), error: { code: 'debate_save_failed', message } });
        return refused(message, 503, 'debate_save_failed');
      }
      if ('problem' in started) return { refused: { status: 400, code: 'invalid_arguments', message: started.problem, ...(started.path ? { path: started.path } : {}) } };
      if (dispatch.debateFailure) {
        delete dispatch.debateFailure;
        await this.journal.save(this.recordOf(dispatch));
      }
      const { debate } = started;
      return { started: started.started, debate: { id: debate.id, agents: debate.agents.map(participant => board.participants[participant]?.name ?? 'An agent'), tone: debate.tone ?? null } };
    };
    const reply = await callAgentTool(this.store, name, call, offer, startDebate);
    // A new object takes the badge once it is on the board and the reply says which it is.
    if (step && target === undefined && !running!.ended && reply.status === 200) { this.badges.move(step.progress.agentId, addedObject(reply.body)); this.store.news.changed(); }
    const run = current;
    // A write names its task: a late call from an earlier task's process is not this task's.
    if (run && (taskId === undefined || taskId === run.taskId)) {
      const measured = measure(call, reply, performance.now() - started);
      run.boardCall(measured);
      // Opening a guide by name is how a guide is used; listing them is not.
      const guide = record(call) && record(call['arguments']) ? call['arguments']['name'] : undefined;
      if (measured.tool === 'read_guide' && measured.status === 200 && typeof guide === 'string') run.step('guide', guide);
    }
    return reply;
  }

  /** How many agent tasks wait for their agent and how many it is working on. */
  queue() {
    const tasks = [...this.requests.values()].map(task => task.progress.status);
    return { queued: tasks.filter(status => status === 'queued').length, active: tasks.filter(status => status === 'active').length };
  }

  /**
   * The agents on now, as the board calls them, which is what people type to mention one: an agent whose name a person
   * already uses is marked, and one renamed or turned off is not here though it stays a participant.
   */
  agentNames(): string[] {
    return (this.adapter.agents ?? []).map(this.nameOnBoard);
  }

  private readonly nameOnBoard = (name: string) => this.store.participants[agentId(this.store.boardId, name)]?.name ?? name;

  /** Adds each connected agent to the board as a participant, so collaborators can mention it. */
  async connect(): Promise<void> {
    for (const name of this.adapter.agents ?? []) {
      const participantId = agentId(this.store.boardId, name);
      const logo = this.adapter.agentIcon?.(name);
      await this.store.changeAgent(participantId, async board => {
        const known = board.participants[participantId];
        if (known) {
          const commands: ChangeRequest['commands'] = [];
          // A rename that only changed letter case is the same participant, which takes the new spelling.
          if (known.name !== name && sameName(known.name, name)) commands.push({ type: 'rename', participantId, name });
          // An agent that joined before it had a logo takes it; an image someone chose for it stays.
          if (logo && known.icon !== logo && !iconAssetId(known.icon) && !isAgentIcon(known.icon)) commands.push({ type: 'icon', participantId, icon: logo });
          if (!commands.length) return { result: undefined };
          return { result: undefined, request: { id: `agent-update-${hash(`${participantId}\n${board.revision}`).slice(0, 32)}`, commands } };
        }
        const profile = { ...agentProfile(board, participantId, name), ...(logo ? { icon: logo } : {}) };
        return { result: undefined, profile, request: {
          id: `agent-join-${hash(participantId).slice(0, 32)}`, commands: [{ type: 'rename', participantId, name: profile.name }],
        } };
      });
    }
    // Debates a stopped host left running pick up where they were, once the agents are on the board again.
    this.debates.resume();
  }

  /** The messages addressed to a connected agent, with that agent's participant. */
  private mentioned(board: Board, messages: readonly CreatedMessage[]) {
    return [...agentMentions(board, messages, new Set((this.adapter.agents ?? []).map(name => agentId(board.id, name))))];
  }

  /**
   * Records each request a change is about to put on the board as queued, so a host that stops between the save and the start still
   * knows of it. A record whose message was never saved is dropped by the next start.
   */
  readonly journalMentions: BeforeSave = async (board, messages) => {
    const requests = new Map(this.mentioned(board, messages).map(mention => [mention.messageId, mention]));
    for (const { discussionId, message, request } of this.debates.requestsIn(board, messages)) {
      requests.set(message.id, { discussionId, messageId: message.id, agentId: request.agentIds[0] });
    }
    await Promise.all([...requests.values()].map(({ discussionId, messageId, agentId: addressed }) => this.journal.save(this.recordOf(this.accept(board, {
      discussion: board.discussions.find(item => item.id === discussionId)!, origin: messages.find(({ message }) => message.id === messageId)!.message,
      agentId: addressed, agentName: board.participants[addressed]!.name, payload: { messageId },
    })))));
  };

  /** The task of a request as it is accepted: queued, for the message `origin` that asks it. */
  private accept(board: Board, { discussion, origin, agentId, agentName, payload }: { discussion: Discussion; origin: Message; agentId: string; agentName: string; payload: unknown }): Accepted {
    return {
      progress: { requestId: origin.id, taskId: origin.id, agentId, agentName, status: 'queued' }, discussionId: discussion.id, objectId: discussion.origin.objectId,
      fingerprint: fingerprint([discussion.id, agentId, payload]), requester: this.requesterOf(board, origin), acceptedAt: new Date().toISOString(),
    };
  }

  /**
   * Who a message's task runs for. The host's connectors serve only a request a person at the host started, however it reached the agent:
   * the secret every agent process holds proves nothing about who asked.
   */
  private requesterOf(board: Board, message: Message): Requester { return agentChain(board).starter(message) === this.store.ownerId ? 'host' : 'guest'; }

  /**
   * Starts a task for each message saved in the accepted change that mentions a connected agent: a person's, or
   * an agent's answer handing the work to another agent (`start` enforces the hop limit).
   * A message goes to the first connected agent it mentions other than its author; saving it again starts nothing.
   */
  async dispatchMentions(messages: readonly CreatedMessage[]): Promise<void> {
    const names = this.adapter.agents ?? [];
    if (!names.length) return;
    const board = this.store.read();
    const agents = new Map(names.map(name => [agentId(board.id, name), name]));
    // A request for a debate starts one, and is not an ordinary mention of the agents it names.
    const debating = this.debates.dispatch(board, messages);
    for (const [id, opening] of debating) {
      void opening.then(() => this.journal.remove(id), () => { /* A restart still needs the request's record. */ });
    }
    for (const { discussionId, messageId, agentId: addressed } of this.mentioned(board, messages.filter(({ message }) => !debating.has(message.id)))) {
      if (this.requests.has(messageId)) continue;
      // Saved message mentions refer to participants validated by the board authority.
      const { status } = this.start(agents.get(addressed)!, { discussionId, requestId: messageId, payload: { messageId } },
        () => mentionPayload(this.store, { discussionId, messageId, agentName: board.participants[addressed]!.name }));
      // A request FRAMES refuses to start, such as a hand-off past the hop limit, is not one a restart could cut short.
      if (status >= 400) void this.journal.remove(messageId);
    }
  }

  async idle(): Promise<void> {
    // A task may start a debate and a debate's turn may queue another task, so go round until neither is left.
    do {
      await this.debates.idle();
      await Promise.all([...this.sessions.values()].map(queue => queue.tail));
      await this.writes;
      await this.journal.idle();
    } while (this.debates.busy() || [...this.requests.values()].some(task => task.progress.status === 'queued' || task.progress.status === 'active'));
  }

  progress(objectId: string | null): AgentTaskProgress[] {
    return [
      ...[...this.recovered.values()].filter(task => task.record.objectId === objectId).map(task => task.progress),
      ...[...this.requests.values()].filter(task => task.objectId === objectId).map(task => task.progress),
    ];
  }

  /**
   * The tasks every browser on the board may show: those queued or working, and those that failed or were interrupted within the
   * last hour, oldest first. Browsers read this from each board poll, so it is small and holds no request text.
   */
  visibleRuns(now = Date.now()): { id: string; agent: string; status: AgentTaskStatus; activity?: string }[] {
    const recent = (at: string) => now - Date.parse(at) < RECENT_FAILURE_MS;
    const entries = [
      ...[...this.recovered.values()].map(({ progress, record }) => ({ progress, at: record.acceptedAt })),
      ...[...this.requests.values()].map(({ progress, acceptedAt }) => ({ progress, at: acceptedAt })),
    ].filter(({ progress, at }) => progress.status === 'queued' || progress.status === 'active' || ((progress.status === 'failed' || progress.status === 'interrupted') && recent(at)));
    return entries.sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_LISTED_RUNS)
      .map(({ progress: { requestId, agentName, status, activity } }) => ({ id: requestId, agent: agentName, status, ...activity ? { activity } : {} }));
  }

  /** Where each working agent's badge is: the same for every browser on the board. */
  visibleBadges(now = Date.now()): Badge[] { return this.badges.visible(now); }
  /** When the badges shown will next change by themselves, as the host paces them; undefined when none will. */
  nextBadgeChange(now = Date.now()): number | undefined { return this.badges.nextChange(now); }

  /** A step the agent takes itself: it is working, but on no board object. */
  private native(progress: AgentTaskProgress, kind: 'project' | 'image') {
    if (progress.status !== 'active') return;
    progress.activity = kind === 'image' ? 'Generating an image…' : 'Working in the project…';
    this.badges.move(progress.agentId, null);
    this.store.news.changed();
  }

  /** Starts a task from a request sent over HTTP. */
  dispatch(name: string, input: unknown): AgentReply {
    if (!record(input) || typeof input['requestId'] !== 'string' || !idPattern.test(input['requestId'])
      || typeof input['discussionId'] !== 'string' || !idPattern.test(input['discussionId']) || !Object.hasOwn(input, 'payload')) {
      return fault(400, 'invalid_arguments', 'Send a discussionId, requestId and payload.');
    }
    return this.start(name, { discussionId: input['discussionId'], requestId: input['requestId'], payload: input['payload'] });
  }

  /** Queues the agent named `name` to answer a saved message. Starting the same request again reports its progress. */
  start(name: string, { discussionId, requestId, payload }: TaskRequest, loadPayload?: () => Promise<unknown>): AgentReply {
    const board = this.store.read(), { id: boardId } = board;
    const identity = agentIdentity(board, name);
    if (identity.problem !== undefined) return fault(400, 'invalid_arguments', identity.problem);
    const { participantId, profile } = identity;
    const discussion = board.discussions.find(item => item.id === discussionId);
    const origin = discussion?.messages.find(message => message.id === requestId);
    const author = origin && board.participants[origin.authorId];
    if (!discussion || !origin || !author) return fault(404, 'request_missing', 'Use a saved request from this board’s discussion.');
    // An agent's answer may hand the work on, but never to itself and only twice in a chain a person started.
    if (author.kind === 'agent') {
      if (origin.authorId === participantId) return fault(409, 'request_self', 'An agent cannot start a task for itself.');
      if (agentChain(board).hops(origin) > MAX_AGENT_HOPS) return fault(409, 'hop_limit', `Agents can hand work to each other at most ${MAX_AGENT_HOPS} times in a row.`);
    }
    const accepted = this.accept(board, { discussion, origin, agentId: participantId, agentName: profile.name, payload });
    const { progress, fingerprint: signature } = accepted;
    const previous = this.requests.get(requestId);
    if (previous) {
      if (previous.fingerprint !== signature) return fault(409, 'request_conflict', 'This request already has an agent task.');
      return { status: 200, body: previous.progress };
    }
    const lost = this.recovered.get(requestId);
    if (lost) {
      if (lost.record.fingerprint !== signature) return fault(409, 'request_conflict', 'This request already has an agent task.');
      return { status: 200, body: lost.progress };
    }
    // A saved result is also a receipt. A restarted host must never rerun that request.
    // Agents may also write through their own board tools (`frames mcp`) with the request's task ID.
    const saved = agentTasks(board).get(requestId);
    if (saved?.result) return fault(409, 'request_finished', 'This request already has a saved result.');
    if (saved) return fault(409, 'request_incomplete', 'This request already changed the board without saving a result.');
    const task: Dispatch = { ...accepted, record: this.runs.begin({ agent: profile.name, taskId: requestId }, kind => this.native(progress, kind)) };
    this.requests.set(requestId, task);
    this.store.news.changed();
    void this.journal.save(this.recordOf(task));
    // Capture the saved board now, without waiting for its document reads.
    const context = loadPayload ? loadPayload().catch(error => {
      this.log.error(`gathering the board context for the ${profile.name} agent`, error, { opaque: true });
      return unreadableContext;
    }) : Promise.resolve(payload);
    const queue = this.sessions.get(participantId) ?? { tail: Promise.resolve() };
    this.sessions.set(participantId, queue);
    const openSession = () => {
      const session = queue.session ??= Promise.resolve().then(() => this.adapter.open({ boardId, agentId: participantId, name }));
      // Forget a failed open so the next task tries again.
      session.catch(() => { if (queue.session === session) queue.session = undefined; });
      return session;
    };
    queue.tail = queue.tail.then(() => this.run(task, name, context, openSession));
    return { status: 202, body: progress };
  }

  /**
   * Runs one agent turn the host itself started, such as a turn of a debate: it answers no message and is queued behind the agent's
   * other tasks. What the agent replied is returned for the host to place; nothing is saved here.
   */
  async turn(name: string, { id, payload, objectId, requester }: { id: string; payload: unknown; objectId: string | null; requester: Requester }): Promise<AgentOutcome> {
    const board = this.store.read(), { id: boardId } = board;
    const identity = agentIdentity(board, name);
    if (identity.problem !== undefined) return { status: 'failed', code: 'invalid_arguments', explanation: identity.problem };
    const { participantId, profile } = identity;
    const progress: AgentTaskProgress = { requestId: id, taskId: id, agentId: participantId, agentName: profile.name, status: 'queued' };
    const task: Dispatch = { progress, discussionId: '', objectId, fingerprint: '', requester, acceptedAt: new Date().toISOString(), turn: true,
      record: this.runs.begin({ agent: profile.name, taskId: id }, kind => this.native(progress, kind)) };
    this.requests.set(id, task);
    this.store.news.changed();
    const queue = this.sessions.get(participantId) ?? { tail: Promise.resolve() };
    this.sessions.set(participantId, queue);
    const outcome = new Promise<AgentOutcome>(resolve => {
      queue.tail = queue.tail.then(async () => {
        const session = queue.session ??= Promise.resolve().then(() => this.adapter.open({ boardId, agentId: participantId, name }));
        session.catch(() => { if (queue.session === session) queue.session = undefined; });
        const result = await this.execute(task, name, Promise.resolve(payload), () => session).catch((): AgentOutcome => runtimeFailure);
        if (this.working.get(participantId) === task.record) this.working.delete(participantId);
        progress.status = result.status;
        delete progress.activity;
        this.requests.delete(id);
        this.store.news.changed();
        this.writes = this.writes.then(() => task.record.finish(result));
        resolve(result);
      });
    });
    return outcome;
  }

  /** What the agent running the turn `id` is doing now, in the words of its progress. */
  activity(id: string): string | undefined { return this.requests.get(id)?.progress.activity; }

  private resultId(requestId: string) { return `agent-result-${hash(requestId)}`; }

  /** Runs the agent on a task, recording the run, and reports how it ended. Nothing is saved to the board here. */
  private async execute(task: Dispatch, name: string, context: Promise<unknown>, openSession: () => Promise<AgentSession>): Promise<AgentOutcome> {
    const { progress } = task;
    progress.status = 'active';
    progress.activity = 'Working…';
    this.store.news.changed();
    task.startedAt = new Date().toISOString();
    task.record.start();
    this.working.set(progress.agentId, task.record);
    let outcome: AgentOutcome;
    let step = 0;
    let running = true;
    try {
      const payload = await context;
      // The record says the agent is working before it can change anything, so a stop from here on is never mistaken for a request that never began.
      if (!task.turn && !await this.journal.save(this.recordOf(task))) {
        return { status: 'failed', code: 'start_save_failed', explanation: `FRAMES could not record the start. ${progress.agentName} did not run.` };
      }
      outcome = payload === unreadableContext ? contextFailure : await (await openSession()).run(payload, {
        requestId: progress.requestId, taskId: progress.taskId,
        run: task.record, requester: task.requester, nameOnBoard: this.nameOnBoard,
        call: (tool, args) => {
          if (!running) return Promise.resolve(fault(409, 'task_finished', 'This agent task has ended.'));
          return this.call(name, {
            requestId: `agent-call-${hash(`${progress.taskId}:${++step}`)}`, taskId: progress.taskId, tool, arguments: args,
          });
        },
      });
    } catch (error) {
      this.log.error(`running the ${name} agent`, error, { opaque: true });
      outcome = runtimeFailure;
    } finally {
      running = false;
      task.ended = true;
      this.badges.end(progress.agentId);
      this.store.news.changed();
    }
    return outcome;
  }

  private async run(task: Dispatch, name: string, context: Promise<unknown>, openSession: () => Promise<AgentSession>) {
    const { progress, discussionId } = task;
    let outcome = await this.execute(task, name, context, openSession);
    outcome = task.debateFailure ?? outcome;
    const resultId = this.resultId(progress.requestId);
    let fresh = false, answered = false;
    try {
      fresh = await this.store.changeAgent(progress.agentId, async board => {
        const text = outcome.explanation.slice(0, MAX_MESSAGE_LENGTH);
        // An answer that names another agent hands the work over; only a finished answer does.
        const mentions = outcome.status === 'completed' ? mentionsIn(text, board.participants).filter(id => board.participants[id]?.kind === 'agent') : [];
        // A replayed save adds nothing, so it hands nothing over a second time.
        const isNew = !board.discussions.some(item => item.messages.some(message => message.id === resultId));
        return {
          result: isNew,
          profile: agentProfile(board, progress.agentId, name),
          beforeSave: this.journalMentions,
          request: {
            id: resultId, taskId: progress.taskId,
            commands: [{ type: 'reply', discussionId, message: {
              id: resultId, text, mentions,
              ...outcome.status === 'completed' && task.suggestions && { suggestions: task.suggestions },
            } }],
          },
        };
      });
      answered = true;
    } catch (error) {
      this.log.error(`saving the ${name} agent's result`, error);
      outcome = { status: 'failed', code: 'result_save_failed', explanation: 'FRAMES could not save the agent result.' };
    }
    if (this.working.get(progress.agentId) === task.record) this.working.delete(progress.agentId);
    progress.status = outcome.status;
    delete progress.activity;
    if (outcome.status === 'failed') progress.error = { code: outcome.code, message: outcome.explanation };
    this.store.news.changed();
    const answer = fresh ? this.store.read().discussions.find(item => item.id === discussionId)?.messages.find(message => message.id === resultId) : undefined;
    if (answer?.mentions.length) {
      await this.dispatchMentions([{ discussionId, message: answer }]).catch((error: unknown) => {
        this.log.error('starting agents for the saved mentions', error, { opaque: true });
      });
    }
    // The agent's next task starts without waiting for this record to reach the disk.
    this.writes = this.writes.then(() => task.record.finish(outcome));
    // The answer on the board now tells what became of the task; only a task whose answer could not be saved is still the journal's to report.
    void (answered ? this.journal.remove(progress.requestId) : this.journal.save(this.recordOf(task)));
  }
}
