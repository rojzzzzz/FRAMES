import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import type { ModelChoice } from './agent-settings.ts';

export type CodexTurnResult = { threadId: string; reply: string } | AgentOutcome;
const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });
const unavailable = failed('runtime_unavailable', 'Install Codex and make codex available on the host PATH.');
const runtimeError = failed('runtime_error', 'Codex could not complete the request. Check the host CLI and sign-in.');
const rpc = { initialize: 1, thread: 2, turn: 3, skills: 4 };

/** One App Server process and turn, including native session resume and shutdown. */
/** `skillRoots` are extra folders of skills for this App Server process only: Codex's own skill folders and config stay as they are. */
export async function runCodexTurn({ executable, prefix = [], cwd, resumeId, prompt, config, timeoutMs = 120_000, skillRoots }: {
  executable?: string; prefix?: string[]; cwd: string; resumeId?: string; prompt: string; config?: object; timeoutMs?: number; skillRoots?: string[];
}): Promise<CodexTurnResult> {
  const command = executable ?? await findCodex();
  if (!command) return unavailable;
  return new Promise(resolve => {
    const child = spawn(command, [...prefix, 'app-server', '--listen', 'stdio://'], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let result: CodexTurnResult | undefined;
    let threadId: string | undefined;
    let turnId: string | undefined;
    let reply = '';
    let buffer = '';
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
      resolve(result ?? runtimeError);
    });
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');

    const startThread = () => send(resumeId
      ? { id: rpc.thread, method: 'thread/resume', params: { threadId: resumeId, cwd, excludeTurns: true, ...(config ? { config } : {}) } }
      : { id: rpc.thread, method: 'thread/start', params: { cwd, ...(config ? { config } : {}) } });

    function receive(message: unknown) {
      if (!record(message)) return;
      const { id, method, params, result: response } = message;
      if (typeof method === 'string' && id !== undefined) {
        // An unattended board task has no operator to answer native requests.
        const approval = method.endsWith('/requestApproval') || method === 'applyPatchApproval' || method === 'execCommandApproval';
        stop(approval
          ? failed('permission_required', `Codex requested approval${attempt(params)}. The agent task stopped.`)
          : failed('interaction_required', 'Codex requested client interaction. The agent task stopped.'));
        return;
      }
      if (id === rpc.initialize) {
        if (!record(response)) return stop(runtimeError);
        send({ method: 'initialized' });
        if (skillRoots?.length) send({ id: rpc.skills, method: 'skills/extraRoots/set', params: { extraRoots: skillRoots } });
        else startThread();
      } else if (id === rpc.skills) {
        // A Codex without this request answers with an error; the guides still reach the agent through `read_guide`.
        startThread();
      } else if (id === rpc.thread) {
        const thread = record(response) && response.thread;
        if (!record(thread) || typeof thread.id !== 'string' || (resumeId && resumeId !== thread.id)) {
          return stop(resumeId ? failed('session_unavailable', 'Codex could not resume the board session.') : runtimeError);
        }
        threadId = thread.id;
        send({ id: rpc.turn, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }] } });
      } else if (id === rpc.turn) {
        const turn = record(response) && response.turn;
        if (!record(turn) || typeof turn.id !== 'string') return stop(runtimeError);
        if (turnId && turnId !== turn.id) return stop(runtimeError);
        turnId = turn.id;
      } else if (threadId && record(params) && params.threadId === threadId) {
        const { turn, item } = params;
        if (method === 'turn/started' && record(turn) && typeof turn.id === 'string') {
          turnId ??= turn.id;
        }
        if (method === 'item/completed' && turnId && params.turnId === turnId && record(item)
          && item.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') {
          reply = item.text.trim();
        }
        if (method === 'turn/completed' && turnId && record(turn) && turn.id === turnId) {
          if (turn.status === 'interrupted') return stop({ status: 'interrupted', explanation: 'Codex was interrupted.' });
          if (turn.status !== 'completed') return stop(runtimeError);
          result = { threadId, reply };
          // Let Codex flush its own session before the next process resumes it.
          child.stdin.end();
        }
      }
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while (!result && (newline = buffer.indexOf('\n')) !== -1) {
        if (newline > 1024 * 1024) return stop(runtimeError);
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        try { receive(JSON.parse(line)); }
        catch { stop(runtimeError); }
      }
      if (buffer.length > 1024 * 1024) stop(runtimeError);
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
        if (message.id === rpc.initialize) { send({ method: 'initialized' }); list(); }
        if (message.id !== rpc.thread) continue;
        const result = record(message.result) ? message.result : undefined;
        if (!result || !Array.isArray(result.data)) return finish([]);
        for (const model of result.data) {
          if (record(model) && model.hidden !== true && typeof model.model === 'string') {
            const efforts = Array.isArray(model.supportedReasoningEfforts)
              ? model.supportedReasoningEfforts.flatMap(item => record(item) && typeof item.reasoningEffort === 'string' ? [item.reasoningEffort] : []) : [];
            // Codex calls its fast speed the `priority` service tier.
            const fast = Array.isArray(model.serviceTiers) && model.serviceTiers.some(tier => record(tier) && tier.id === 'priority');
            const choice: ModelChoice = { id: model.model, label: typeof model.displayName === 'string' ? model.displayName : model.model, ...(efforts.length ? { efforts } : {}), ...(fast ? { fast } : {}) };
            // The model Codex picks when the host chooses none decides what the Default choice accepts.
            if (model.isDefault === true) models.unshift({ ...choice, id: 'default', label: 'Default' });
            models.push(choice);
          }
        }
        if (typeof result.nextCursor === 'string' && models.length < 100) list(result.nextCursor);
        else finish(models);
      }
      if (buffer.length > 1024 * 1024) finish([]);
    });
    send({ id: rpc.initialize, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' } } });
  });
}

/** What an approval request says Codex tried, as ` to run \`git push\``, or nothing when the request names no step. */
function attempt(params: unknown): string {
  if (!record(params)) return '';
  const shorten = (text: string) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 120 ? line.slice(0, 119) + '…' : line; };
  const command = Array.isArray(params.command) ? params.command.filter(part => typeof part === 'string').join(' ') : params.command;
  if (typeof command === 'string' && command.trim()) return ` to run \`${shorten(command)}\``;
  if (record(params.fileChanges) && Object.keys(params.fileChanges).length) return ` to change ${shorten(Object.keys(params.fileChanges).join(', '))}`;
  if (typeof params.grantRoot === 'string') return ` to change files in ${shorten(params.grantRoot)}`;
  const tool = typeof params.tool === 'string' ? params.tool : typeof params.toolName === 'string' ? params.toolName : undefined;
  if (tool) return ` to use ${shorten(tool)}`;
  return typeof params.reason === 'string' && params.reason.trim() ? ` (${shorten(params.reason)})` : '';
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
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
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
