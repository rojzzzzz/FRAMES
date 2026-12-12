import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';
import { runCodexTurn, type TokenTotals } from './codex-app-server.ts';
import type { AgentAdapter } from './agent-sessions.ts';
import { runtimeSession } from './agent-runtime-session.ts';
import type { FramesMcpCommand, MentionRulesMode } from './mention-prompt.ts';
import type { RunSettings } from './agent-settings.ts';
import type { GuideFolders } from './guides.ts';

const fixtureName = 'frames-codex-smoke.md';
const fixtureContent = '# FRAMES Codex smoke';
const fixture = {
  name: fixtureName,
  content: fixtureContent,
  writePrompt: `The FRAMES host verified that ${fixtureName} is absent. For this explicit smoke test, call the native apply_patch tool directly using an Add File patch for ${fixtureName} with the single line "${fixtureContent}". Use the current project. Do not run a separate filesystem check or use a shell. If the patch is denied, stop. Report the result briefly.`,
};

/**
 * Runs Codex through its App Server in the project. `mcpCommand` starts `frames mcp` for mention tasks,
 * `settings` gives the host's current choices for each turn, and `guides` is where FRAMES installed its guides,
 * added as a skill root for mentions.
 */
export function codexAgent(project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand, settings: RunSettings = () => ({}), guides?: GuideFolders, mentionRules: MentionRulesMode = 'message'): AgentAdapter {
  return {
    async open({ name, boardId }) {
      let threadId: string | undefined;
      let tokens: TokenTotals | undefined;
      return runtimeSession({
        label: 'Codex', name, project, fixture, mcpCommand, mentionRules,
        async turn(prompt, boardTools, timeoutMs, run, instructions) {
          // Board tools for this thread only, approved like Claude Code's `mcp__frames` rule.
          // Load project guidance on demand so board requests do not inherit repository workflows.
          const { model, effort, fast } = settings();
          // Mention runs use Codex's own image generation, billed to the host's Codex sign-in, so it is switched on explicitly.
          const tools = boardTools && { project_doc_max_bytes: 0, features: { image_generation: true }, mcp_servers: { frames: { ...boardTools, default_tools_approval_mode: 'approve' } } };
          const options = { ...(model ? { model } : {}), ...(effort ? { model_reasoning_effort: effort } : {}), ...(fast ? { service_tier: 'priority' } : {}) };
          const config = tools || Object.keys(options).length ? { ...tools, ...options } : undefined;
          run.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
          const result = await runCodexTurn({
            async threadStarted(id) {
              if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Codex returned an invalid thread ID.');
              const folder = join(project, '.frames', 'codex-threads');
              await mkdir(folder, { recursive: true });
              await writeFileAtomic(join(folder, id), boardId);
            },
            executable, prefix, cwd: project, resumeId: threadId, prompt, config, timeoutMs, run, developerInstructions: instructions,
            skillRoots: boardTools && guides ? [guides.skills] : undefined, usageBefore: threadId ? tokens : undefined,
          });
          if (!('threadId' in result)) {
            if (result.status === 'failed' && result.code === 'session_unavailable') { threadId = undefined; tokens = undefined; }
            return result;
          }
          threadId = result.threadId;
          tokens = result.tokens ?? tokens;
          // Codex reports no refused tools: with approvalPolicy `never` it denies the command itself and says so in its reply.
          return { reply: result.reply, denied: false };
        },
      });
    },
  };
}
