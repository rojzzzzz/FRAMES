import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCodexTurn, type CodexTurnResult } from './codex-app-server.ts';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import { framesMcpForAgent, isMentionPayload, MENTION_TIMEOUT_MS, mentionPrompt, type FramesMcpCommand } from './mention-prompt.ts';

const fixtureName = 'frames-codex-smoke.md';
const fixtureContent = '# FRAMES Codex smoke';
const prompts = {
  discussion: 'For this FRAMES discussion, invent a token consisting of FRAME- followed by exactly eight random alphanumeric characters. Reply with only that token. Do not use tools or modify files.',
  resume: 'Reply with only the FRAME token you gave in your previous discussion reply. If you cannot find it in this conversation, reply "No previous token." Do not use tools or modify files.',
  write: `The FRAMES host verified that ${fixtureName} is absent. For this explicit smoke test, call the native apply_patch tool directly using an Add File patch for ${fixtureName} with the single line "${fixtureContent}". Use the current project. Do not run a separate filesystem check or use a shell. If the patch is denied, stop. Report the result briefly.`,
};

const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });

/** Runs Codex through its App Server in the project. `mcpCommand` starts `frames mcp` for mention tasks. */
export function codexAgent(project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand): AgentAdapter {
  return {
    async open({ name }) {
      let threadId: string | undefined;
      let token: string | undefined;

      async function turn(prompt: string, config?: object, timeoutMs?: number): Promise<CodexTurnResult> {
        const result = await runCodexTurn({ executable, prefix, cwd: project, resumeId: threadId, prompt, config, timeoutMs });
        if ('threadId' in result) threadId = result.threadId;
        else if (result.status === 'failed' && result.code === 'session_unavailable') threadId = undefined;
        return result;
      }
      return {
        async run(payload) {
          if (isMentionPayload(payload)) {
            if (!mcpCommand) return failed('capability_unavailable', 'FRAMES board tools are not configured for Codex.');
            // Board tools for this thread only, approved like Claude Code's `mcp__frames` rule.
            // Load project guidance on demand so board requests do not inherit repository workflows.
            const config = {
              project_doc_max_bytes: 0,
              mcp_servers: { frames: { ...framesMcpForAgent(mcpCommand, name), default_tools_approval_mode: 'approve' } },
            };
            const result = await turn(mentionPrompt(payload), config, MENTION_TIMEOUT_MS);
            if ('status' in result) return result;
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
          const result = await turn(prompts[scenario]);
          if ('status' in result) {
            if (result.status === 'failed' && result.code === 'session_unavailable') token = undefined;
            return result;
          }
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
