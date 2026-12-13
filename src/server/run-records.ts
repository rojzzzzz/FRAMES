import { mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';

/** How many run records `.frames/runs` keeps; the oldest go first. */
const KEEP_RUNS = 200;
const MAX_TEXT = 500;
const MAX_DETAIL = 160;
/** Each list in a record stops here; the rest is only counted. */
const MAX_ITEMS = 500;
/** A temporary file this old belongs to a write that died. */
const STALE_TMP_MS = 5 * 60_000;
/** Messages an agent sends that are known to hold no board text. Any other message is kept as a size only. */
const KNOWN_MESSAGES = [/^You(?:’|')ve hit your usage limit\b/, /^You have hit your usage limit\b/, /^API Error: 429\b/];
/** What a run ended with, as `AgentSessions` knows it. */
export type RunOutcome = { status: 'completed' | 'interrupted' | 'failed'; code?: string; explanation: string };

/** What the host asked an agent to run with. An absent entry is the agent's own choice. */
export type AskedSettings = { model?: string; effort?: string; fast?: boolean };
/**
 * What the agent reported it ran with: its model and effort (Claude Code reports no effort), its speed (Claude `fast_mode_state`
 * and why it is off, Codex service tier) and, for Codex, its approval policy and sandbox.
 */
export type AppliedSettings = {
  model?: string | undefined; effort?: string | undefined; speed?: string | undefined; speedReason?: string;
  approvalPolicy?: string | undefined; sandbox?: string | undefined;
};
/** What an agent reports it spent. Cost only where the agent reports one. */
export type Usage = {
  inputTokens?: number | undefined; cacheReadTokens?: number | undefined; cacheWriteTokens?: number | undefined; outputTokens?: number | undefined; reasoningTokens?: number | undefined;
  costUsd?: number | undefined; turns?: number | undefined; agentDurationMs?: number | undefined; apiDurationMs?: number | undefined; contextWindow?: number | undefined;
};
/** One usage window an agent reported, such as Codex's 5-hour window. `resetsAt` is epoch seconds. */
export type RateWindow = { window: string; usedPercent?: number | undefined; windowMinutes?: number | undefined; resetsAt?: number | undefined };
/** Why the agent itself said a turn failed, in its own words: Claude's `api_error_status` and result, Codex's `codexErrorInfo` and message. */
export type AgentError = { category?: string; status?: number | string; message?: string };
/** One call to a board tool, measured where it reaches the host. */
export type BoardCall = {
  tool: string; argChars: number; resultChars: number; status: number; errorCode?: string; errorMessage?: string; latencyMs: number;
  argumentShape?: Record<string, { type: string; length?: number }>;
};

/**
 * What an agent adapter tells the record of its run. Everything is a size, a name or a number the agent reported:
 * never a document, a prompt, an environment or a secret.
 * `native` is a tool of the agent itself (`detail`: its file, command or pattern, shortened), `guide` a FRAMES guide it opened,
 * `toolSearch` one lookup of a deferred tool, and `stopped` / `denied` a step that needed an approval and did not get one
 * (the agent stopped the task, or was refused and went on).
 */
export interface RunLog {
  /** Transient tool-start signal for the discussion; never saved in the run record. */
  activity?(kind: 'project' | 'image'): void;
  request(info: { product: string; origin?: string; instructionChars: number; contextChars: number }): void;
  asked(settings: AskedSettings): void;
  applied(settings: AppliedSettings): void;
  mark(moment: 'process' | 'firstOutput'): void;
  step(kind: 'native' | 'toolSearch' | 'guide' | 'stopped' | 'denied', name: string, detail?: string): void;
  usage(usage: Usage): void;
  rateLimits(windows: RateWindow[]): void;
  agentError(error: AgentError): void;
}

/** Stands in where nothing records, such as a session driven by hand. */
export const noRun: RunLog = {
  request() {}, asked() {}, applied() {}, mark() {}, step() {}, usage() {}, rateLimits() {}, agentError() {},
};

const slug = (text: string, max: number) => text.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'agent';
/** An ISO time, or nothing for a number that is no time: an agent's own figures must not stop a record from being written. */
const iso = (ms: number | undefined) => {
  const time = new Date(ms ?? NaN);
  return Number.isFinite(time.getTime()) ? time.toISOString() : undefined;
};

const escapeRoot = (root: string) => root.split(/[\\/]+/).filter(Boolean).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');

/** What a `Run` needs from its records: the clock, a way to hide what must not reach disk, and a place to write. */
type Sink = { now: () => number; scrub: (text: string, max?: number) => string; write: (name: string, record: object) => Promise<void>; log: HostLog };

/**
 * One JSON file per agent task in `.frames/runs`, newest 200 kept. Host state: git-ignored, never holds a secret
 * (`secrets`, credentials in commands and headers, and the host's own folders are hidden), a document (only sizes)
 * or free text from an agent (only known messages).
 */
export class RunRecords {
  private readonly options: { keep?: number; secrets?: readonly string[]; now?: () => number; log?: HostLog };
  private readonly roots: [RegExp, RegExp];

  constructor(private readonly project: string, options: { keep?: number; secrets?: readonly string[]; now?: () => number; log?: HostLog } = {}) {
    this.options = options;
    const root = (path: string, flags = 'gi') => new RegExp(escapeRoot(path), flags);
    // The project first: it usually lies inside the home folder.
    this.roots = [root(project), root(homedir())];
  }

  private get folder() { return join(this.project, '.frames', 'runs'); }

  /** Starts the record of one task. It is written when the task finishes, whatever the outcome. */
  begin(task: { agent: string; taskId: string }, activity?: (kind: 'project' | 'image') => void): Run {
    return new Run({
      now: this.options.now ?? Date.now, scrub: (text, max) => this.scrub(text, max), write: (name, record) => this.write(name, record),
      log: this.options.log ?? new HostLog(),
    }, task, activity);
  }

  /** Hides what must never reach disk from a text the agent or a command produced, and shortens it. */
  private scrub(text: string, max = MAX_TEXT): string {
    let clean = text;
    for (const secret of this.options.secrets ?? []) if (secret) clean = clean.split(secret).join('[hidden]');
    clean = clean.replace(this.roots[0], '<project>').replace(this.roots[1], '~')
      .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\r\n]+/gi, '~').replace(/\/(?:home|Users)\/[^/"'\s]+/g, '~');
    return clean
      .replace(/(\\?"[\w.-]*(?:key|token|secret|passw(?:or)?d|credential)[\w.-]*\\?"\s*:\s*\\?")[^"\\]*/gi, '$1[hidden]')
      .replace(/Bearer\s+[^\s"'`]+/gi, 'Bearer [hidden]')
      .replace(/\b(Basic|Digest|Token)\s+(?!\[hidden\])[^\s"'`]+/g, '$1 [hidden]')
      .replace(/([\w.-]*(?:key|token|secret|passw(?:or)?d|credential)[\w.-]*)(\s*=\s*)[^\s"'`&]+/gi, '$1$2[hidden]')
      .replace(/\b(authorization|x-api-key|api-key)(\s*:\s*)(?!Bearer\b|Basic\b|Digest\b|Token\b)[^\s"'`]+/gi, '$1$2[hidden]')
      .replace(/(--(?:password|passwd|token|secret|api-key|user|proxy-user)\s+|\s-u\s+)[^\s"'`]+/gi, '$1[hidden]')
      .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+:[^\s/@"']+@/gi, '$1[hidden]@')
      .replace(/\b(?:sk|ghp|gho|ghs|ghu|xox[a-z])[-_][A-Za-z0-9_-]{8,}/g, '[hidden]')
      .replace(/\s+/g, ' ').trim().slice(0, max);
  }

  private async write(name: string, record: object) {
    await mkdir(this.folder, { recursive: true });
    await writeFileAtomic(join(this.folder, name), JSON.stringify(record, null, 2) + '\n');
    // Pruning is housekeeping: one file it cannot remove is logged and never stops the rest.
    const log = this.options.log ?? new HostLog();
    const tidy = (file: string) => unlink(join(this.folder, file)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') log.error('pruning the run records', error, { opaque: true }); });
    const files = await readdir(this.folder);
    // The newest records are the ones that sort last: their names start with the time the task was queued.
    const records = files.filter(file => file.endsWith('.json')).sort();
    for (const old of records.slice(0, Math.max(0, records.length - (this.options.keep ?? KEEP_RUNS)))) await tidy(old);
    for (const file of files.filter(item => item.endsWith('.tmp'))) {
      const info = await stat(join(this.folder, file)).catch(() => undefined);
      if (info && Date.now() - info.mtimeMs > STALE_TMP_MS) await tidy(file);
    }
  }
}

/** The record of one agent task, from queued to finished. */
export class Run implements RunLog {
  private readonly times: { queued: number; started?: number; process?: number; firstOutput?: number; ended?: number };
  private readonly omitted = { boardCalls: 0, nativeTools: 0, approvals: 0 };
  private readonly data: {
    product?: string; request?: object; asked?: AskedSettings; applied: AppliedSettings; usage: Usage; rateLimits?: RateWindow[];
    boardCalls: BoardCall[]; nativeTools: { name: string; detail?: string }[]; toolSearches: number; guides: string[];
    approvals: { decision: 'stopped' | 'denied'; tool: string; attempt?: string }[]; agentError?: AgentError;
  } = { applied: {}, usage: {}, boardCalls: [], nativeTools: [], toolSearches: 0, guides: [], approvals: [] };

  /** @internal Made by `RunRecords.begin`. */
  constructor(private readonly sink: Sink, private readonly task: { agent: string; taskId: string }, private readonly onActivity?: (kind: 'project' | 'image') => void) {
    this.times = { queued: sink.now() };
  }

  get taskId() { return this.task.taskId; }
  activity(kind: 'project' | 'image') { this.onActivity?.(kind); }
  /** The agent begins work on the task. */
  start() { this.times.started = this.sink.now(); }
  request(info: { product: string; origin?: string; instructionChars: number; contextChars: number }) {
    this.data.product = info.product;
    this.data.request = { ...(info.origin ? { origin: info.origin } : {}), instructionChars: info.instructionChars, contextChars: info.contextChars };
  }
  asked(settings: AskedSettings) { this.data.asked = settings; }
  applied(settings: AppliedSettings) { Object.assign(this.data.applied, settings); }
  mark(moment: 'process' | 'firstOutput') { this.times[moment] ??= this.sink.now(); }
  usage(usage: Usage) { Object.assign(this.data.usage, usage); }
  rateLimits(windows: RateWindow[]) { this.data.rateLimits = windows.slice(0, 10); }
  agentError(error: AgentError) { this.data.agentError = error; }
  boardCall(call: BoardCall) {
    this.add('boardCalls', {
      ...call,
      ...(call.errorMessage === undefined ? {} : { errorMessage: this.sink.scrub(call.errorMessage) }),
      ...(call.argumentShape === undefined ? {} : { argumentShape: Object.fromEntries(Object.entries(call.argumentShape).map(([key, shape]) => [this.sink.scrub(key), shape])) }),
    });
  }

  /** Adds to a list that stops at 500 entries and counts what did not fit. */
  private add<K extends 'boardCalls' | 'nativeTools' | 'approvals'>(list: K, item: (typeof this.data)[K][number]) {
    if (this.data[list].length >= MAX_ITEMS) this.omitted[list]++;
    else (this.data[list] as unknown[]).push(item);
  }

  step(kind: 'native' | 'toolSearch' | 'guide' | 'stopped' | 'denied', name: string, detail?: string) {
    const text = detail ? this.sink.scrub(detail, MAX_DETAIL) : undefined;
    if (kind === 'toolSearch') this.data.toolSearches++;
    else if (kind === 'guide') { if (!this.data.guides.includes(name) && this.data.guides.length < MAX_ITEMS) this.data.guides.push(name); }
    else if (kind === 'native') this.add('nativeTools', { name, ...(text ? { detail: text } : {}) });
    else this.add('approvals', { decision: kind, tool: name, ...(text ? { attempt: text } : {}) });
  }

  /** Writes the record. Whatever goes wrong is logged: a record is never a reason to fail the task or hold up the agent's next one. */
  async finish(outcome: RunOutcome): Promise<void> {
    try {
      const ended = this.sink.now();
      this.times.ended = ended;
      const { sink, task, data, times, omitted } = this;
      const { agentError } = data;
      const record = {
        version: 1,
        agent: task.agent,
        ...(data.product ? { product: data.product } : {}),
        taskId: task.taskId,
        ...(data.request ? { request: data.request } : {}),
        settings: { ...(data.asked ? { asked: data.asked } : {}), applied: data.applied },
        times: {
          queued: iso(times.queued), ...(times.started ? { started: iso(times.started) } : {}),
          ...(times.process ? { process: iso(times.process) } : {}), ...(times.firstOutput ? { firstOutput: iso(times.firstOutput) } : {}), ended: iso(ended),
        },
        durationMs: ended - (times.started ?? times.queued),
        usage: data.usage,
        ...(data.rateLimits ? { rateLimits: data.rateLimits.map(({ resetsAt, ...window }) => ({ ...window, ...(resetsAt === undefined ? {} : { resetsAt: iso(resetsAt * 1000) }) })) } : {}),
        boardCalls: data.boardCalls,
        nativeTools: data.nativeTools,
        toolSearches: data.toolSearches,
        guides: data.guides,
        approvals: data.approvals,
        ...(omitted.boardCalls || omitted.nativeTools || omitted.approvals ? { omitted: Object.fromEntries(Object.entries(omitted).filter(([, count]) => count)) } : {}),
        outcome: {
          status: outcome.status,
          ...(outcome.status === 'failed' ? { code: outcome.code } : {}),
          // What FRAMES showed can hold the agent's own reply, and that can quote the board: the record keeps its size, and the agent's error.
          explanationChars: outcome.explanation.length,
          ...(agentError ? { agentError: {
            ...(agentError.category ? { category: agentError.category } : {}),
            ...(agentError.status === undefined ? {} : { status: agentError.status }),
            // An agent's words can echo a document: only a message known to hold none is kept, next to its size.
            ...(agentError.message ? { messageChars: agentError.message.length } : {}),
            ...(agentError.message && KNOWN_MESSAGES.some(known => known.test(agentError.message!)) ? { message: sink.scrub(agentError.message) } : {}),
          } } : {}),
        },
      };
      const name = `${new Date(times.queued).toISOString().replace(/[:.]/g, '-')}-${slug(task.agent, 40)}-${task.taskId.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64)}.json`;
      await sink.write(name, record);
    } catch (error) { this.sink.log.error(`recording the ${this.task.agent} run`, error, { opaque: true }); }
  }
}
