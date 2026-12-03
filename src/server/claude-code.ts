import { execFile, type ExecException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { record } from './agent-write.ts';
import { boardToolsFor, isMentionPayload, MENTION_TIMEOUT_MS, mentionPrompt, type BoardTools } from './mention-prompt.ts';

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
 * and `boardTools` starts `frames mcp` for mention tasks.
 */
export function claudeCodeAgent(project: string, executable?: string, prefix: string[] = [], boardTools?: BoardTools): AgentAdapter {
  return {
    async open({ name }) {
      let sessionId: string | undefined;
      let discussionToken: string | undefined;
      return {
        async run(payload) {
          if (isMentionPayload(payload)) {
            if (!boardTools) return failure('capability_unavailable', 'FRAMES board tools are not configured for Claude Code.');
            const command = executable ?? await findClaude();
            const id = sessionId ?? randomUUID();
            // Board tools for this run only: the agent's own configuration and permission rules stay as they are.
            const tools = ['--mcp-config', JSON.stringify({ mcpServers: { frames: boardToolsFor(boardTools, name) } }), '--allowedTools', 'mcp__frames'];
            const run = command && await runClaude(command, prefix, project, sessionId ? '--resume' : '--session-id', id, mentionPrompt(payload), tools, MENTION_TIMEOUT_MS);
            if (!run || run.error?.code === 'ENOENT') {
              return failure('runtime_unavailable', 'Install Claude Code and make claude available on the host PATH.');
            }
            if (run.error?.killed) return failure('runtime_timeout', 'Claude Code did not finish in time.');
            let result: unknown;
            try { result = JSON.parse(run.output); } catch { /* Startup errors may have no JSON result. */ }
            if (!record(result) || result.type !== 'result' || result.session_id !== id) {
              return failure('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
            }
            sessionId = id;
            if (Array.isArray(result.permission_denials) && result.permission_denials.length > 0) {
              // Keep what the agent said: it may have answered the rest of the request.
              const answer = typeof result.result === 'string' ? result.result.trim() : '';
              return failure('permission_denied', `${answer ? answer + '\n\n' : ''}Claude Code denied a tool request.`);
            }
            if (run.error || result.is_error !== false || typeof result.result !== 'string' || !result.result.trim()) {
              return failure('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
            }
            return { status: 'completed', explanation: result.result.trim() };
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
          const command = executable ?? await findClaude();
          const id = sessionId ?? randomUUID();
          const run = command && await runClaude(command, prefix, project, sessionId ? '--resume' : '--session-id', id, prompts[scenario]);
          if (!run || run.error?.code === 'ENOENT') {
            return failure('runtime_unavailable', 'Install Claude Code and make claude available on the host PATH.');
          }
          const { error, output } = run;
          if (error?.killed) return failure('runtime_timeout', 'Claude Code did not finish in time.');

          let result: unknown;
          try { result = JSON.parse(output); } catch { /* Startup errors may have no JSON result. */ }
          if (!record(result) || result.type !== 'result' || result.session_id !== id) {
            return failure('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
          }
          if (Array.isArray(result.permission_denials) && result.permission_denials.length > 0) {
            sessionId = id;
            return failure('permission_denied', 'Claude Code denied a tool request.');
          }
          if (error || result.is_error !== false || typeof result.result !== 'string' || !result.result.trim()) {
            return failure('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
          }
          sessionId = id;
          const reply = result.result.trim();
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
