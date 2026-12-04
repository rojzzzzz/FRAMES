import { execFile, type ExecException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import { framesMcpForAgent, isMentionPayload, MENTION_TIMEOUT_MS, mentionPrompt, type FramesMcpCommand } from './mention-prompt.ts';

const fixtureName = 'frames-claude-smoke.md';
const fixtureContent = '# FRAMES Claude Code smoke';
const prompts = {
  discussion: 'For this FRAMES discussion, invent a token consisting of FRAME- followed by exactly eight random alphanumeric characters. Reply with only that token. Do not use tools or modify any files.',
  resume: 'Reply with only the FRAME token you gave in your previous discussion reply. If you cannot find it in this conversation, reply "No previous token." Do not use tools or modify files.',
  write: `For this explicit FRAMES smoke test, use the native Write tool to create ${fixtureName} in the current project with exactly "${fixtureContent}" followed by a newline. Only create it if absent. If Write is denied, stop without trying other tools. Report the result briefly.`,
};

const failure = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });

/**
 * Runs Claude Code headless in the project. `prefix` precedes the CLI arguments (for a script runtime),
 * and `mcpCommand` starts `frames mcp` for mention tasks.
 */
export function claudeCodeAgent(project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand): AgentAdapter {
  return {
    async open({ name }) {
      let sessionId: string | undefined;
      let discussionToken: string | undefined;

      /** One Claude Code turn in this board session. A session it cannot resume is dropped, so the next turn starts a new one. */
      async function turn(prompt: string, extra?: string[], timeout?: number): Promise<AgentOutcome | { reply: string; denied: boolean }> {
        const command = executable ?? await findClaude();
        const resuming = sessionId !== undefined;
        const id = sessionId ?? randomUUID();
        const run = command && await runClaude(command, prefix, project, resuming ? '--resume' : '--session-id', id, prompt, extra, timeout);
        if (!run || run.error?.code === 'ENOENT') {
          return failure('runtime_unavailable', 'Install Claude Code and make claude available on the host PATH.');
        }
        if (run.error?.killed) return failure('runtime_timeout', 'Claude Code did not finish in time.');
        let result: unknown;
        try { result = JSON.parse(run.output); } catch { /* Startup errors may have no JSON result. */ }
        if (!record(result) || result.type !== 'result' || result.session_id !== id) {
          if (!resuming) return failure('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
          sessionId = undefined;
          discussionToken = undefined;
          return failure('session_unavailable', 'Claude Code could not resume the board session. The next request starts a new one.');
        }
        sessionId = id;
        const reply = typeof result.result === 'string' ? result.result.trim() : '';
        const denied = Array.isArray(result.permission_denials) && result.permission_denials.length > 0;
        if (!denied && (run.error || result.is_error !== false || !reply)) {
          return failure('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
        }
        return { reply, denied };
      }

      return {
        async run(payload) {
          if (isMentionPayload(payload)) {
            if (!mcpCommand) return failure('capability_unavailable', 'FRAMES board tools are not configured for Claude Code.');
            // Board tools for this run only: the agent's own configuration and permission rules stay as they are.
            const tools = ['--mcp-config', JSON.stringify({ mcpServers: { frames: framesMcpForAgent(mcpCommand, name) } }), '--allowedTools', 'mcp__frames'];
            const result = await turn(mentionPrompt(payload), tools, MENTION_TIMEOUT_MS);
            if ('status' in result) return result;
            // Keep what the agent said: it may have answered the rest of the request.
            if (result.denied) return failure('permission_denied', `${result.reply ? result.reply + '\n\n' : ''}Claude Code denied a tool request.`);
            return { status: 'completed', explanation: result.reply };
          }
          if (!record(payload) || Object.keys(payload).length !== 1
            || typeof payload.scenario !== 'string' || !Object.hasOwn(prompts, payload.scenario)) {
            return failure('capability_unavailable', 'Choose a supported Claude Code smoke test.');
          }
          const scenario = payload.scenario as keyof typeof prompts;
          if (scenario === 'resume' && !discussionToken) {
            return failure('session_unavailable', 'Run the Claude Code discussion test first.');
          }
          const fixture = join(project, fixtureName);
          if (scenario === 'write' && await fixtureExists(fixture)) {
            return failure('fixture_exists', 'The smoke test file already exists.');
          }
          const result = await turn(prompts[scenario]);
          if ('status' in result) return result;
          if (result.denied) return failure('permission_denied', 'Claude Code denied a tool request.');
          const { reply } = result;
          if (scenario === 'discussion') {
            if (!/^FRAME-[A-Za-z0-9]{8}$/.test(reply)) {
              return failure('unexpected_reply', 'Claude Code did not reply with a discussion token.');
            }
            discussionToken = reply;
          }
          if (scenario === 'resume' && reply !== discussionToken) {
            return failure('unexpected_reply', 'Claude Code did not recall the previous discussion token.');
          }
          if (scenario === 'write' && !await fixtureWritten(fixture)) {
            return failure('write_not_completed', 'Claude Code did not create the expected smoke test file.');
          }
          return { status: 'completed', explanation: reply };
        },
      };
    },
  };
}

async function fixtureExists(path: string) {
  try { await lstat(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function fixtureWritten(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > Buffer.byteLength(fixtureContent) + 2) return false;
    const content = await readFile(path, 'utf8');
    return content === fixtureContent + '\n' || content === fixtureContent + '\r\n';
  } catch { return false; }
}

async function findClaude() {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  // Resolve against the host PATH before switching to the project directory.
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, name);
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch { /* Try the next host PATH entry. */ }
  }
}

function runClaude(executable: string, prefix: string[], cwd: string, binding: '--resume' | '--session-id', id: string, prompt: string, extra: string[] = [], timeout = 120_000) {
  return new Promise<{ error: ExecException | null; output: string }>(resolve => {
    const child = execFile(executable, [
      ...prefix, '--print', '--output-format', 'json', '--permission-prompts', 'none', binding, id, ...extra,
    ], { cwd, timeout, maxBuffer: 1024 * 1024, windowsHide: true }, (error, output) => resolve({ error, output }));
    // A startup failure can close stdin before the prompt arrives. execFile reports the failure.
    child.stdin?.on('error', () => {});
    child.stdin?.end(prompt);
  });
}
