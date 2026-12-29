import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { MAX_ASSET_BYTES } from '../domain/board.ts';
import type { AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import type { ModelChoice } from './agent-settings.ts';
import { noRun, type RunLog } from './run-records.ts';

/** The token counts Codex reports for a whole thread. */
export type TokenTotals = Record<string, number>;
export type CodexTurnResult = { threadId: string; reply: string; tokens?: TokenTotals } | AgentOutcome;
const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });
const unavailable = failed('runtime_unavailable', 'Install Codex and make codex available on the host PATH.');
const runtimeError = failed('runtime_error', 'Codex could not complete the request. Check the host CLI and sign-in.');
const rpc = { initialize: 1, thread: 2, turn: 3, skills: 4, config: 5 };
// Image events can include one full base64 asset alongside the usual 1 MiB of protocol data.
const maxLineBytes = 4 * Math.ceil(MAX_ASSET_BYTES / 3) + 1024 * 1024;

/** One App Server process and turn, including native session resume and shutdown. */
/** `skillRoots` are extra folders of skills for this App Server process only: Codex's own skill folders and config stay as they are. */
/** `run` is told what Codex reports about the turn: its settings, tokens, rate limits, steps and errors. */
/** `offline` turns off every MCP server the host's Codex config has but the ones in `config`, and the network of the turn's commands. */
export async function runCodexTurn({ executable, prefix = [], cwd, resumeId, prompt, config, developerInstructions, timeoutMs = 120_000, skillRoots,
  usageBefore, threadStarted, run = noRun, offline = false }: {
  executable?: string | undefined; prefix?: string[]; cwd: string; resumeId?: string | undefined; prompt: string;
  config?: { mcp_servers?: Record<string, object> } & Record<string, unknown> | undefined; developerInstructions?: string | undefined;
  timeoutMs?: number | undefined; skillRoots?: string[] | undefined; offline?: boolean;
  /** The thread's token totals after its previous turn, so a resumed thread reports this turn's tokens only. */
  usageBefore?: TokenTotals | undefined; run?: RunLog;
  /** Persist board ownership before the thread can generate and attach images. */
  threadStarted?: (id: string) => Promise<void>;
}): Promise<CodexTurnResult> {
  const command = executable ?? await findCodex();
  if (!command) return unavailable;
  return new Promise(resolve => {
    const child = spawn(command, [...prefix, 'app-server', '--listen', 'stdio://'], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    run.mark('process');
    // Codex's own words when it dies without saying why: the end of its stderr.
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2000); });
    let result: CodexTurnResult | undefined;
    let threadId: string | undefined;
    let turnId: string | undefined;
    let reply = '';
    let tokens: TokenTotals | undefined;
    let sandboxPolicy: object | undefined;
    let buffer = '';
    let lineBytes = 0;
    const stop = (outcome: CodexTurnResult) => {
      if (result) return;
      result = outcome;
      child.kill();
    };
    const timeout = setTimeout(() => {
      if (result) child.kill();
      else stop(failed('runtime_timeout', 'Codex did not finish in time.'));
    }, timeoutMs);
    child.once('error', (error: NodeJS.ErrnoException) => stop(error.code === 'ENOENT' ? unavailable : runtimeError));
    child.stdin.on('error', () => stop(runtimeError));
    child.once('close', () => {
      clearTimeout(timeout);
      if (!result && stderr.trim()) run.agentError({ category: 'exited', message: stderr });
      resolve(result ?? runtimeError);
    });
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');

    // The thread starts once Codex has said what the host's config would load, so an offline thread can leave it out.
    const openThread = () => offline ? send({ id: rpc.config, method: 'config/read', params: { cwd } }) : startThread();

    // Unattended: with `never` the sandbox denies a command that needs approval, Codex says so and the turn finishes (RS-01). An approval request that still arrives is stopped below.
    const startThread = () => send(resumeId
      ? { id: rpc.thread, method: 'thread/resume', params: { threadId: resumeId, cwd, approvalPolicy: 'never', excludeTurns: true, ...(config ? { config } : {}), ...(developerInstructions ? { developerInstructions } : {}) } }
      : { id: rpc.thread, method: 'thread/start', params: { cwd, approvalPolicy: 'never', ...(config ? { config } : {}), ...(developerInstructions ? { developerInstructions } : {}) } });

    function receive(message: unknown) {
      if (!record(message)) return;
      const { id, method, params, result: response } = message;
      if (typeof method === 'string' && id !== undefined) {
        // An unattended board task has no operator to answer native requests.
        const approval = method.endsWith('/requestApproval') || method === 'applyPatchApproval' || method === 'execCommandApproval';
        if (approval) run.step('stopped', method, attempt(params).replace(/^ \(?/, '').replace(/\)$/, ''));
        stop(approval
          ? failed('permission_required', `Codex requested approval${attempt(params)}. The agent task stopped.`)
          : failed('interaction_required', 'Codex requested client interaction. The agent task stopped.'));
        return;
      }
      if (id === rpc.initialize) {
        if (!record(response)) return stop(runtimeError);
        send({ method: 'initialized' });
        if (skillRoots?.length) send({ id: rpc.skills, method: 'skills/extraRoots/set', params: { extraRoots: skillRoots } });
        else openThread();
      } else if (id === rpc.skills) {
        // A Codex without this request answers with an error; the guides still reach the agent through `read_guide`.
        openThread();
      } else if (id === rpc.config) {
        // Without the list nothing can be turned off, so the request does not run.
        const effective = record(response) && response['config'];
        if (!record(effective)) return stop(runtimeError);
        const own = config?.mcp_servers ?? {};
        const others = Object.keys(record(effective['mcp_servers']) ? effective['mcp_servers'] : {}).filter(name => !Object.hasOwn(own, name));
        config = { ...config, mcp_servers: { ...own, ...Object.fromEntries(others.map(name => [name, { enabled: false }])) } };
        startThread();
      } else if (id === rpc.thread) {
        const thread = record(response) && response['thread'];
        if (!record(thread) || typeof thread['id'] !== 'string' || (resumeId && resumeId !== thread['id'])) {
          return stop(resumeId ? failed('session_unavailable', 'Codex could not resume the board session.') : runtimeError);
        }
        threadId = thread['id'];
        started(response, run);
        if (offline) sandboxPolicy = withoutNetwork(record(response) ? response['sandbox'] : undefined);
        const start = () => { if (!result) send({ id: rpc.turn, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }], ...(sandboxPolicy ? { sandboxPolicy } : {}) } }); };
        if (threadStarted) void threadStarted(threadId).then(start, () => stop(runtimeError));
        else start();
      } else if (id === rpc.turn) {
        const turn = record(response) && response['turn'];
        if (!record(turn) || typeof turn['id'] !== 'string') return stop(runtimeError);
        if (turnId && turnId !== turn['id']) return stop(runtimeError);
        turnId = turn['id'];
      } else if (method === 'account/rateLimits/updated') {
        rateLimits(params, run);
      } else if (threadId && record(params) && params['threadId'] === threadId) {
        const { turn, item } = params;
        if (turnId && params['turnId'] === turnId) tokens = watch(method, params, run, usageBefore) ?? tokens;
        if (method === 'turn/started' && record(turn) && typeof turn['id'] === 'string') {
          turnId ??= turn['id'];
        }
        if (method === 'item/completed' && turnId && params['turnId'] === turnId && record(item)
          && item['type'] === 'agentMessage' && item['phase'] !== 'commentary' && typeof item['text'] === 'string') {
          reply = item['text'].trim();
        }
        if (method === 'turn/completed' && turnId && record(turn) && turn['id'] === turnId) {
          if (turn['status'] === 'interrupted') return stop({ status: 'interrupted', explanation: 'Codex was interrupted.' });
          if (turn['status'] !== 'completed') {
            if (record(turn['error'])) run.agentError(codexError(turn['error']));
            return stop(runtimeError);
          }
          result = { threadId, reply, ...(tokens ? { tokens } : {}) };
          // Let Codex flush its own session before the next process resumes it.
          child.stdin.end();
        }
      }
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      let start = 0;
      while (!result && start < chunk.length) {
        const newline = chunk.indexOf('\n', start);
        const part = chunk.slice(start, newline === -1 ? chunk.length : newline);
        lineBytes += Buffer.byteLength(part);
        if (lineBytes > maxLineBytes) {
          return stop(failed('runtime_error', 'Codex sent a message larger than the App Server line limit. Try a smaller image or a shorter reply.'));
        }
        buffer += part;
        if (newline === -1) return;
        const line = buffer.trim();
        buffer = '';
        lineBytes = 0;
        start = newline + 1;
        if (!line) continue;
        try { receive(JSON.parse(line)); }
        catch { stop(runtimeError); }
      }
    });
    send({ id: rpc.initialize, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' } } });
  });
}

/** The models the installed Codex offers, as its App Server lists them, or none when Codex cannot answer in time. */
export async function codexModels({ executable, prefix = [], cwd, timeoutMs = 15_000 }: {
  executable?: string; prefix?: string[]; cwd: string; timeoutMs?: number;
}): Promise<ModelChoice[]> {
  const command = executable ?? await findCodex();
  if (!command) return [];
  return new Promise(resolve => {
    const child = spawn(command, [...prefix, 'app-server', '--listen', 'stdio://'], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const models: ModelChoice[] = [];
    let buffer = '', done = false;
    const finish = (listed: ModelChoice[]) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      child.kill();
      resolve(listed);
    };
    const timeout = setTimeout(() => finish([]), timeoutMs);
    child.once('error', () => finish([]));
    child.once('close', () => finish([]));
    child.stdin.on('error', () => finish([]));
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    const list = (cursor?: string) => send({ id: rpc.thread, method: 'model/list', params: cursor ? { cursor } : {} });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while (!done && (newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        let message: unknown;
        try { message = JSON.parse(line); } catch { continue; }
        if (!record(message)) continue;
        if (message['id'] === rpc.initialize) { send({ method: 'initialized' }); list(); }
        if (message['id'] !== rpc.thread) continue;
        const result = record(message['result']) ? message['result'] : undefined;
        if (!result || !Array.isArray(result['data'])) return finish([]);
        for (const model of result['data']) {
          if (record(model) && model['hidden'] !== true && typeof model['model'] === 'string') {
            const efforts = Array.isArray(model['supportedReasoningEfforts'])
              ? model['supportedReasoningEfforts'].flatMap(item => record(item) && typeof item['reasoningEffort'] === 'string' ? [item['reasoningEffort']] : []) : [];
            // Codex calls its fast speed the `priority` service tier.
            const fast = Array.isArray(model['serviceTiers']) && model['serviceTiers'].some(tier => record(tier) && tier['id'] === 'priority');
            const choice: ModelChoice = { id: model['model'], label: typeof model['displayName'] === 'string' ? model['displayName'] : model['model'], ...(efforts.length ? { efforts } : {}), ...(fast ? { fast } : {}) };
            // The model Codex picks when the host chooses none decides what the Default choice accepts.
            if (model['isDefault'] === true) models.unshift({ ...choice, id: 'default', label: 'Default' });
            models.push(choice);
          }
        }
        if (typeof result['nextCursor'] === 'string' && models.length < 100) list(result['nextCursor']);
        else finish(models);
      }
      if (buffer.length > 1024 * 1024) finish([]);
    });
    send({ id: rpc.initialize, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' } } });
  });
}

/** The apps (connectors) the installed Codex has, as its App Server lists them in `app/installed`. Rejects when Codex cannot answer in time. */
export async function codexInstalledApps({ executable, prefix = [], cwd, timeoutMs = 15_000 }: {
  executable?: string; prefix?: string[]; cwd: string; timeoutMs?: number;
}): Promise<unknown> {
  const command = executable ?? await findCodex();
  if (!command) throw new Error('Codex is not installed.');
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...prefix, 'app-server', '--listen', 'stdio://'], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let buffer = '', done = false;
    const finish = (answer: unknown, error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      child.kill();
      if (error) reject(error); else resolve(answer);
    };
    const timeout = setTimeout(() => finish(undefined, new Error('timed out')), timeoutMs);
    child.once('error', error => finish(undefined, error));
    child.once('close', () => finish(undefined, new Error('Codex stopped.')));
    child.stdin.on('error', () => finish(undefined, new Error('Codex stopped.')));
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while (!done && (newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        let message: unknown;
        try { message = JSON.parse(line); } catch { continue; }
        if (!record(message)) continue;
        if (message['id'] === rpc.initialize) { send({ method: 'initialized' }); send({ id: rpc.thread, method: 'app/installed', params: {} }); }
        if (message['id'] === rpc.thread) {
          if (record(message['result'])) finish(message['result']); else finish(undefined, new Error('Codex did not list its apps.'));
        }
      }
      if (buffer.length > 1024 * 1024) finish(undefined, new Error('Codex sent too much.'));
    });
    send({ id: rpc.initialize, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' }, capabilities: { experimentalApi: true } } });
  });
}

/** What an approval request says Codex tried, as ` to run \`git push\``, or nothing when the request names no step. */
function attempt(params: unknown): string {
  if (!record(params)) return '';
  const shorten = (text: string) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 120 ? line.slice(0, 119) + '…' : line; };
  const command = Array.isArray(params['command']) ? params['command'].filter(part => typeof part === 'string').join(' ') : params['command'];
  if (typeof command === 'string' && command.trim()) return ` to run \`${shorten(command)}\``;
  if (record(params['fileChanges']) && Object.keys(params['fileChanges']).length) return ` to change ${shorten(Object.keys(params['fileChanges']).join(', '))}`;
  if (typeof params['grantRoot'] === 'string') return ` to change files in ${shorten(params['grantRoot'])}`;
  const tool = typeof params['tool'] === 'string' ? params['tool'] : typeof params['toolName'] === 'string' ? params['toolName'] : undefined;
  if (tool) return ` to use ${shorten(tool)}`;
  return typeof params['reason'] === 'string' && params['reason'].trim() ? ` (${shorten(params['reason'])})` : '';
}

/**
 * Whether Codex can start its sandbox, as the host sees it: undefined when it can, otherwise the cause and the fix.
 * Codex on Windows cannot launch its sandbox helper from an install path past 260 characters, so every command would
 * ask to run outside the sandbox. The raw error goes to `log`. Other systems are not checked.
 */
export async function codexSandboxProblem({ executable, prefix = [], cwd, timeoutMs = 20_000, platform = process.platform, log = text => console.error(text) }: {
  executable?: string; prefix?: string[]; cwd: string; timeoutMs?: number; platform?: string; log?: (text: string) => void;
}): Promise<string | undefined> {
  if (platform !== 'win32') return;
  const command = executable ?? await findCodex();
  if (!command) return;
  // A sandbox that works is remembered for this executable; a problem is checked again, as the host may have fixed it.
  const key = [command, ...prefix].join('|');
  const known = sandboxChecks.get(key);
  if (known) return known;
  const check = runSandboxCheck(command, prefix, cwd, timeoutMs, log);
  sandboxChecks.set(key, check);
  void check.then(problem => { if (problem && sandboxChecks.get(key) === check) sandboxChecks.delete(key); });
  return check;
}

const sandboxChecks = new Map<string, Promise<string | undefined>>();

function runSandboxCheck(command: string, prefix: string[], cwd: string, timeoutMs: number, log: (text: string) => void): Promise<string | undefined> {
  return new Promise(resolve => {
    const child = spawn(command, [...prefix, 'sandbox', '--', 'cmd', '/c', 'exit 0'], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', done = false;
    const finish = (problem?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      child.kill();
      resolve(problem);
    };
    const timeout = setTimeout(() => { log(`Codex sandbox check timed out after ${timeoutMs} ms (${command}).`); finish('Codex’s sandbox did not answer in time.'); }, timeoutMs);
    // A Codex that cannot run at all is reported where it is used, not as a sandbox problem.
    child.once('error', () => finish());
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { if (output.length < 8192) output += chunk; });
    child.once('close', code => {
      if (code === 0) return finish();
      log(`Codex sandbox check failed (${command}, exit ${code}): ${output.trim()}`);
      finish(/os error 3|cannot find the path/i.test(output)
        ? String.raw`Codex’s sandbox cannot start because its install path is too long. Reinstall Codex at a shorter path: npm config set prefix C:\tools\npm`
        : 'Codex’s sandbox cannot start. Reinstall Codex.');
    });
  });
}

async function findCodex() {
  const windows = process.platform === 'win32';
  const target = process.arch === 'x64' ? 'x86_64-pc-windows-msvc' : process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : undefined;
  for (const directory of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const direct = join(directory, windows ? 'codex.exe' : 'codex');
    const candidates = [direct];
    if (windows && target) {
      // Resolve npm's native Windows binary without running a shell or a project-local shim.
      const npm = join(directory, 'node_modules', '@openai', 'codex');
      const vendor = join('vendor', target, 'bin', 'codex.exe');
      candidates.push(join(npm, 'node_modules', '@openai', 'codex-win32-' + process.arch, vendor), join(npm, vendor));
      candidates.push(join(directory, 'node_modules', '@openai', 'codex-win32-' + process.arch, vendor));
    }
    for (const candidate of candidates) {
      if (await stat(candidate).then(info => info.isFile(), () => false)) return candidate;
    }
  }
}

/**
 * The thread's sandbox with no network for its commands, never looser than it was: full access becomes a workspace sandbox,
 * and one FRAMES does not know becomes read-only.
 */
function withoutNetwork(sandbox: unknown): object {
  const type = record(sandbox) ? sandbox['type'] : undefined;
  if (record(sandbox) && (type === 'readOnly' || type === 'workspaceWrite')) return { ...sandbox, networkAccess: false };
  if (type === 'externalSandbox') return { type, networkAccess: 'restricted' };
  return type === 'dangerFullAccess' ? { type: 'workspaceWrite', networkAccess: false } : { type: 'readOnly', networkAccess: false };
}

/** What `thread/start` or `thread/resume` says the turn runs with. */
function started(response: unknown, run: RunLog) {
  if (!record(response)) return;
  const text = (value: unknown) => typeof value === 'string' ? value : undefined;
  run.applied({
    model: text(response['model']), effort: text(response['reasoningEffort']), speed: text(response['serviceTier']), approvalPolicy: text(response['approvalPolicy']),
    sandbox: record(response['sandbox']) ? text(response['sandbox']['type']) : text(response['sandbox']),
  });
}

/** `account/rateLimits/updated`: how much of each usage window the account has used, and when it resets. */
function rateLimits(params: unknown, run: RunLog) {
  if (!record(params) || !record(params['rateLimits'])) return;
  const number = (value: unknown) => typeof value === 'number' ? value : undefined;
  const windows = ['primary', 'secondary'].flatMap(window => {
    const limit = params['rateLimits'] as Record<string, unknown>;
    const entry = limit[window];
    return record(entry) ? [{ window, usedPercent: number(entry['usedPercent']), windowMinutes: number(entry['windowDurationMins']), resetsAt: number(entry['resetsAt']) }] : [];
  });
  if (windows.length) run.rateLimits(windows);
}

/** The agent's own error, as Codex sends it: `codexErrorInfo` is a name, or an object keyed by the name. */
function codexError(error: Record<string, unknown>) {
  const info = error['codexErrorInfo'];
  const category = typeof info === 'string' ? info : record(info) ? Object.keys(info)[0] : undefined;
  const detail = record(info) && category && record(info[category]) ? info[category] : undefined;
  const status = detail && (typeof detail['httpStatusCode'] === 'number' ? detail['httpStatusCode'] : undefined);
  return { ...(category ? { category } : {}), ...(status ? { status } : {}), ...(typeof error['message'] === 'string' ? { message: error['message'] } : {}) };
}

/** Items that are Codex thinking or talking, not working: they are not steps. */
const NOT_STEPS = new Set(['agentMessage', 'userMessage', 'reasoning', 'plan', 'contextCompaction']);

/** What a notification of the running turn tells the run record: the first output, tokens, errors and each tool Codex used. */
function watch(method: unknown, params: Record<string, unknown>, run: RunLog, before: TokenTotals = {}): TokenTotals | undefined {
  const number = (value: unknown) => typeof value === 'number' ? value : undefined;
  if (typeof method === 'string' && method.startsWith('item/') && !(record(params['item']) && params['item']['type'] === 'userMessage')) run.mark('firstOutput');
  let totals: TokenTotals | undefined;
  if (method === 'thread/tokenUsage/updated' && record(params['tokenUsage']) && record(params['tokenUsage']['total'])) {
    // Codex counts cached tokens inside the input tokens, and counts the whole thread: this turn's share is the rise since the last turn.
    const total = params['tokenUsage']['total'];
    totals = Object.fromEntries(Object.entries(total).flatMap(([name, value]) => typeof value === 'number' ? [[name, value]] : []));
    const turn = (name: string) => { const value = number(total[name]); return value === undefined ? undefined : value >= (before[name] ?? 0) ? value - (before[name] ?? 0) : value; };
    run.usage({
      inputTokens: turn('inputTokens'), cacheReadTokens: turn('cachedInputTokens'), cacheWriteTokens: turn('cacheWriteInputTokens'),
      outputTokens: turn('outputTokens'), reasoningTokens: turn('reasoningOutputTokens'), contextWindow: number(params['tokenUsage']['modelContextWindow']),
    });
  }
  if (method === 'error' && record(params['error']) && params['willRetry'] !== true) run.agentError(codexError(params['error']));
  if (method === 'item/started' && record(params['item']) && typeof params['item']['type'] === 'string'
    && !NOT_STEPS.has(params['item']['type']) && !(params['item']['type'] === 'mcpToolCall' && params['item']['server'] === 'frames')) {
    run.activity?.(params['item']['type'] === 'imageGeneration' ? 'image' : 'project');
  }
  if (method !== 'item/completed' || !record(params['item']) || typeof params['item']['type'] !== 'string' || NOT_STEPS.has(params['item']['type'])) return totals;
  const { item } = params;
  if (item['type'] === 'mcpToolCall') {
    // FRAMES's own board tools reach the host, which records them with their sizes and errors.
    if (item['server'] !== 'frames') run.step('native', `${String(item['server'])}.${String(item['tool'])}`);
  } else if (item['type'] === 'commandExecution') {
    const command = typeof item['command'] === 'string' ? item['command'] : undefined;
    run.step('native', 'shell', command);
    const guide = command?.match(/guides[\\/]+skills[\\/]+([\w-]+)[\\/]+SKILL\.md/)?.[1];
    if (guide) run.step('guide', guide);
  } else if (item['type'] === 'fileChange') {
    const paths = Array.isArray(item['changes']) ? item['changes'].flatMap(change => record(change) && typeof change['path'] === 'string' ? [change['path']] : []) : [];
    run.step('native', 'fileChange', paths.slice(0, 10).join(', ') || undefined);
  } else {
    run.step('native', String(item['type']));
  }
  return totals;
}
