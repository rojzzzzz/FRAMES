import { spawn } from 'node:child_process';
import { lstat, readFile, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { record } from './agent-write.ts';
import { framesMcpForAgent, isMentionPayload, MENTION_TIMEOUT_MS, mentionPrompt, type FramesMcpCommand } from './mention-prompt.ts';

const fixtureName = 'frames-codex-smoke.md';
const fixtureContent = '# FRAMES Codex smoke';
const prompts = {
  discussion: 'For this FRAMES discussion, invent a token consisting of FRAME- followed by exactly eight random alphanumeric characters. Reply with only that token. Do not use tools or modify files.',
  resume: 'Reply with only the FRAME token you gave in your previous discussion reply. If you cannot find it in this conversation, reply "No previous token." Do not use tools or modify files.',
  write: `The FRAMES host verified that ${fixtureName} is absent. For this explicit smoke test, call the native apply_patch tool directly using an Add File patch for ${fixtureName} with the single line "${fixtureContent}". Use the current project. Do not run a separate filesystem check or use a shell. If the patch is denied, stop. Report the result briefly.`,
};

type RunResult = { threadId: string; reply: string } | AgentOutcome;
const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });
const unavailable = failed('runtime_unavailable', 'Install Codex and make codex available on the host PATH.');
const runtimeError = failed('runtime_error', 'Codex could not complete the request. Check the host CLI and sign-in.');
const rpc = { initialize: 1, thread: 2, turn: 3 };

/** Runs Codex through its App Server in the project. `mcpCommand` starts `frames mcp` for mention tasks. */
export function codexAgent(project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand): AgentAdapter {
  return {
    async open({ name }) {
      let threadId: string | undefined;
      let token: string | undefined;
      return {
        async run(payload) {
          if (isMentionPayload(payload)) {
            if (!mcpCommand) return failed('capability_unavailable', 'FRAMES board tools are not configured for Codex.');
            const command = executable ?? await findCodex();
            if (!command) return unavailable;
            // Board tools for this thread only, approved like Claude Code's `mcp__frames` rule.
            // Load project guidance on demand so board requests do not inherit repository workflows.
            const config = {
              project_doc_max_bytes: 0,
              mcp_servers: { frames: { ...framesMcpForAgent(mcpCommand, name), default_tools_approval_mode: 'approve' } },
            };
            const result = await runTurn(command, prefix, project, threadId, mentionPrompt(payload), config, MENTION_TIMEOUT_MS);
            if ('status' in result) {
              if (result.status === 'failed' && result.code === 'session_unavailable') threadId = undefined;
              return result;
            }
            threadId = result.threadId;
            return result.reply ? { status: 'completed', explanation: result.reply } : failed('runtime_error', 'Codex finished without a reply.');
          }
          if (!record(payload) || Object.keys(payload).length !== 1
            || typeof payload.scenario !== 'string' || !Object.hasOwn(prompts, payload.scenario)) {
            return failed('capability_unavailable', 'Choose a supported Codex smoke test.');
          }
          const scenario = payload.scenario as keyof typeof prompts;
          if (scenario === 'resume' && !token) return failed('session_unavailable', 'Run the Codex discussion test first.');
          const fixture = join(project, fixtureName);
          if (scenario === 'write' && await fixtureInfo(fixture)) {
            return failed('fixture_exists', 'The smoke test file already exists.');
          }
          const command = executable ?? await findCodex();
          if (!command) return unavailable;
          const result = await runTurn(command, prefix, project, threadId, prompts[scenario]);
          if ('status' in result) {
            if (result.status === 'failed' && result.code === 'session_unavailable') {
              threadId = undefined;
              token = undefined;
            }
            return result;
          }
          threadId = result.threadId;
          if (scenario === 'write') {
            const info = await fixtureInfo(fixture);
            const content = info?.isFile() && info.size <= Buffer.byteLength(fixtureContent) + 2
              ? await readFile(fixture, 'utf8') : undefined;
            if (content !== fixtureContent + '\n' && content !== fixtureContent + '\r\n') {
              return failed('write_not_completed', 'Codex did not create the expected smoke test file.');
            }
            return { status: 'completed', explanation: 'Created ' + fixtureName + '.' };
          }
          if (scenario === 'discussion') {
            if (!/^FRAME-[A-Za-z0-9]{8}$/.test(result.reply)) {
              return failed('unexpected_reply', 'Codex did not reply with a discussion token.');
            }
            token = result.reply;
          }
          if (result.reply !== token) {
            return failed('unexpected_reply', 'Codex did not recall the previous discussion token.');
          }
          return { status: 'completed', explanation: result.reply };
        },
      };
    },
  };
}

async function fixtureInfo(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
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

function runTurn(executable: string, prefix: string[], cwd: string, resumeId: string | undefined, prompt: string, config?: object, timeoutMs = 120_000): Promise<RunResult> {
  return new Promise(resolve => {
    const child = spawn(executable, [...prefix, 'app-server', '--listen', 'stdio://'], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let result: RunResult | undefined;
    let threadId: string | undefined;
    let turnId: string | undefined;
    let reply = '';
    let buffer = '';
    const stop = (outcome: RunResult) => {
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

    function receive(message: unknown) {
      if (!record(message)) return;
      const { id, method, params, result: response } = message;
      if (typeof method === 'string' && id !== undefined) {
        // An unattended board task has no operator to answer native requests.
        const approval = method.endsWith('/requestApproval') || method === 'applyPatchApproval' || method === 'execCommandApproval';
        stop(approval
          ? failed('permission_required', 'Codex requested approval. The agent task stopped.')
          : failed('interaction_required', 'Codex requested client interaction. The agent task stopped.'));
        return;
      }
      if (id === rpc.initialize) {
        if (!record(response)) return stop(runtimeError);
        send({ method: 'initialized' });
        send(resumeId
          ? { id: rpc.thread, method: 'thread/resume', params: { threadId: resumeId, cwd, excludeTurns: true, ...(config ? { config } : {}) } }
          : { id: rpc.thread, method: 'thread/start', params: { cwd, ...(config ? { config } : {}) } });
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
