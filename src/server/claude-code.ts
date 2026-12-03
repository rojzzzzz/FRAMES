import { execFile, type ExecException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { record } from './agent-write.ts';

const writtenReply = 'Created frames-claude-smoke.md.';
const prompts = {
  discussion: 'For this FRAMES discussion, invent a token consisting of FRAME- followed by exactly eight random alphanumeric characters. Reply with only that token. Do not use tools or modify any files.',
  resume: 'Reply with only the FRAME token you gave in your previous discussion reply. If you cannot find it in this conversation, reply "No previous token." Do not use tools or modify files.',
  write: `For this explicit FRAMES smoke test, use the native Write tool to create frames-claude-smoke.md in the current project with exactly "# FRAMES Claude Code smoke" followed by a newline. Only create it if absent. If Write is denied, stop without trying other tools. After a successful Write, reply with exactly: ${writtenReply} Otherwise, explain why the file was not created.`,
};

const failure = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });

export function claudeCodeAgent(project: string, executable?: string): AgentAdapter {
  return {
    async open() {
      let sessionId: string | undefined;
      let discussionToken: string | undefined;
      return {
        async run(payload) {
          if (!record(payload) || Object.keys(payload).length !== 1
            || typeof payload.scenario !== 'string' || !Object.hasOwn(prompts, payload.scenario)) {
            return failure('capability_unavailable', 'Choose a supported Claude Code smoke test.');
          }
          const scenario = payload.scenario as keyof typeof prompts;
          if (scenario === 'resume' && !discussionToken) {
            return failure('session_unavailable', 'Run the Claude Code discussion test first.');
          }
          const command = executable ?? await findClaude();
          const id = sessionId ?? randomUUID();
          const run = command && await runClaude(command, project, sessionId ? '--resume' : '--session-id', id, prompts[scenario]);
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
          if (scenario === 'write' && reply !== writtenReply) {
            return failure('write_not_completed', reply);
          }
          return { status: 'completed', explanation: reply };
        },
      };
    },
  };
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

function runClaude(executable: string, cwd: string, binding: '--resume' | '--session-id', id: string, prompt: string) {
  return new Promise<{ error: ExecException | null; output: string }>(resolve => {
    const child = execFile(executable, [
      '--print', '--output-format', 'json', '--permission-prompts', 'none', binding, id,
    ], { cwd, timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, output) => resolve({ error, output }));
    // A startup failure can close stdin before the prompt arrives. execFile reports the failure.
    child.stdin?.on('error', () => {});
    child.stdin?.end(prompt);
  });
}
