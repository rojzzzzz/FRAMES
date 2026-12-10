import { mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentOutcome } from './agent-sessions.ts';
import { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';

/** How many run records `.frames/runs` keeps; the oldest go first. */
export const KEEP_RUNS = 200;
const MAX_TEXT = 500;
const MAX_DETAIL = 160;

/** What the host asked an agent to run with. An absent entry is the agent's own choice. */
export type AskedSettings = { model?: string; effort?: string; fast?: boolean };
/**
 * What the agent reported it ran with: its model and effort (Claude Code reports no effort), its speed (Claude `fast_mode_state`
 * and why it is off, Codex service tier) and, for Codex, its approval policy and sandbox.
 */
export type AppliedSettings = { model?: string; effort?: string; speed?: string; speedReason?: string; approvalPolicy?: string; sandbox?: string };
/** What an agent reports it spent. Cost only where the agent reports one. */
export type Usage = {
  inputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number; outputTokens?: number; reasoningTokens?: number;
  costUsd?: number; turns?: number; agentDurationMs?: number; apiDurationMs?: number; contextWindow?: number;
};
/** One usage window an agent reported, such as Codex's 5-hour window. `resetsAt` is epoch seconds. */
export type RateWindow = { window: string; usedPercent?: number; windowMinutes?: number; resetsAt?: number };
/** Why the agent itself said a turn failed, in its own words: Claude's `api_error_status` and result, Codex's `codexErrorInfo` and message. */
export type AgentError = { category?: string; status?: number | string; message?: string };
/** One call to a board tool, measured where it reaches the host. */
export type BoardCall = { tool: string; argChars: number; resultChars: number; status: number; errorCode?: string; latencyMs: number };

/**
 * What an agent adapter tells the record of its run. Everything is a size, a name or a number the agent reported:
 * never a document, a prompt, an environment or a secret.
 * `native` is a tool of the agent itself (`detail`: its file, command or pattern, shortened), `guide` a FRAMES guide it opened,
 * `toolSearch` one lookup of a deferred tool, and `stopped` / `denied` a step that needed an approval and did not get one
 * (the agent stopped the task, or was refused and went on).
 */
export interface RunLog {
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

/**
 * One JSON file per agent task in `.frames/runs`, newest 200 kept. Host state: git-ignored, never holds a secret
 * (`secrets` and token-like text are hidden) or a document (only sizes).
 */
export class RunRecords {
  constructor(
    private readonly project: string,
    readonly options: { keep?: number; secrets?: readonly string[]; now?: () => number; log?: HostLog } = {},
  ) {}

  get folder() { return join(this.project, '.frames', 'runs'); }

  /** Starts the record of one task. It is written when the task finishes, whatever the outcome. */
  begin(task: { agent: string; taskId: string }): Run { return new Run(this, task); }

  /** Hides what must never reach disk from a text the agent or a command produced, and shortens it. */
  scrub(text: string, max = MAX_TEXT): string {
    let clean = text;
    for (const secret of this.options.secrets ?? []) if (secret) clean = clean.split(secret).join('[hidden]');
    return clean
      .replace(/Bearer\s+[^\s"'`]+/gi, 'Bearer [hidden]')
      .replace(/\b(key|token|secret|password)(\s*=\s*)[^\s"'`&]+/gi, '$1$2[hidden]')
      .replace(/\b(authorization|x-api-key|api-key)(\s*:\s*)(?!Bearer\b)[^\s"'`]+/gi, '$1$2[hidden]')
      .replace(/(--(?:password|passwd|token|secret|api-key)\s+)[^\s"'`]+/gi, '$1[hidden]')
      .replace(/\b(?:sk|ghp|gho|ghs|ghu|xox[a-z])[-_][A-Za-z0-9_-]{8,}/g, '[hidden]')
      .replace(/\s+/g, ' ').trim().slice(0, max);
  }

  async write(name: string, record: object) {
    await mkdir(this.folder, { recursive: true });
    await writeFileAtomic(join(this.folder, name), JSON.stringify(record, null, 2) + '\n');
    // The newest records are the ones that sort last: their names start with the time the task was queued.
    const records = (await readdir(this.folder)).filter(file => file.endsWith('.json')).sort();
    for (const old of records.slice(0, Math.max(0, records.length - (this.options.keep ?? KEEP_RUNS)))) {
      await unlink(join(this.folder, old)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    }
  }
}

/** The record of one agent task, from queued to finished. */
export class Run implements RunLog {
  private readonly now: () => number;
  private readonly times: { queued: number; started?: number; process?: number; firstOutput?: number; ended?: number };
  private readonly data: {
    product?: string; request?: object; asked?: AskedSettings; applied: AppliedSettings; usage: Usage; rateLimits?: RateWindow[];
    boardCalls: BoardCall[]; nativeTools: { name: string; detail?: string }[]; toolSearches: number; guides: string[];
    approvals: { decision: 'stopped' | 'denied'; tool: string; attempt?: string }[]; agentError?: AgentError;
  } = { applied: {}, usage: {}, boardCalls: [], nativeTools: [], toolSearches: 0, guides: [], approvals: [] };

  constructor(private readonly records: RunRecords, private readonly task: { agent: string; taskId: string }) {
    this.now = records.options.now ?? Date.now;
    this.times = { queued: this.now() };
  }

  get taskId() { return this.task.taskId; }
  /** The agent begins work on the task. */
  start() { this.times.started = this.now(); }
  request(info: { product: string; origin?: string; instructionChars: number; contextChars: number }) {
    this.data.product = info.product;
    this.data.request = { ...(info.origin ? { origin: info.origin } : {}), instructionChars: info.instructionChars, contextChars: info.contextChars };
  }
  asked(settings: AskedSettings) { this.data.asked = settings; }
  applied(settings: AppliedSettings) { Object.assign(this.data.applied, settings); }
  mark(moment: 'process' | 'firstOutput') { this.times[moment] ??= this.now(); }
  usage(usage: Usage) { Object.assign(this.data.usage, usage); }
  rateLimits(windows: RateWindow[]) { this.data.rateLimits = windows; }
  agentError(error: AgentError) { this.data.agentError = error; }
  boardCall(call: BoardCall) { this.data.boardCalls.push(call); }

  step(kind: 'native' | 'toolSearch' | 'guide' | 'stopped' | 'denied', name: string, detail?: string) {
    const text = detail ? this.records.scrub(detail, MAX_DETAIL) : undefined;
    if (kind === 'toolSearch') this.data.toolSearches++;
    else if (kind === 'guide') { if (!this.data.guides.includes(name)) this.data.guides.push(name); }
    else if (kind === 'native') this.data.nativeTools.push({ name, ...(text ? { detail: text } : {}) });
    else this.data.approvals.push({ decision: kind, tool: name, ...(text ? { attempt: text } : {}) });
  }

  /** Writes the record. Whatever goes wrong is logged: a record is never a reason to fail the task or hold up the agent's next one. */
  async finish(outcome: AgentOutcome): Promise<void> {
    try {
      const ended = this.now();
      this.times.ended = ended;
      const { records, task, data, times } = this;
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
        outcome: {
          status: outcome.status,
          ...(outcome.status === 'failed' ? { code: outcome.code } : {}),
          // What FRAMES showed can hold the agent's own reply, and that can quote the board: the record keeps its size, and the agent's error.
          explanationChars: outcome.explanation.length,
          ...(agentError ? { agentError: {
            ...(agentError.category ? { category: agentError.category } : {}),
            ...(agentError.status === undefined ? {} : { status: agentError.status }),
            ...(agentError.message ? { message: records.scrub(agentError.message) } : {}),
          } } : {}),
        },
      };
      const name = `${new Date(times.queued).toISOString().replace(/[:.]/g, '-')}-${slug(task.agent, 40)}-${task.taskId.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64)}.json`;
      await records.write(name, record);
    } catch (error) { (this.records.options.log ?? new HostLog()).error(`recording the ${this.task.agent} run`, error, { opaque: true }); }
  }
}
