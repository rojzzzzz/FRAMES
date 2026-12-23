import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';
import { runCodexTurn, type TokenTotals } from './codex-app-server.ts';
import type { AgentAdapter } from './agent-sessions.ts';
import { runtimeSession } from './agent-runtime-session.ts';
import { AgentBindings } from './agent-bindings.ts';
import type { FramesMcpCommand, MentionRulesMode } from './mention-prompt.ts';
import type { RunSettings } from './agent-settings.ts';
import type { GuideFolders } from './guides.ts';
import type { Connector } from '../domain/connectors.ts';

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
  const bindings = new AgentBindings(project);
  return {
    async open({ name, boardId, agentId }) {
      // The thread this agent had before the host restarted, if Codex still has it.
      const kept = await bindings.get(agentId, 'Codex');
      let threadId: string | undefined = kept?.id;
      let tokens: TokenTotals | undefined = kept?.tokens;
      // The apps the thread's last turn could use. A thread that used other apps is not resumed for a request with different ones.
      let loaded = kept?.policy ?? '';
      return runtimeSession({
        label: 'Codex', name, project, fixture, mcpCommand, mentionRules,
        async turn(prompt, boardTools, timeoutMs, run, instructions, connectors) {
          // Board tools for this thread only, approved like Claude Code's `mcp__frames` rule.
          // Load project guidance on demand so board requests do not inherit repository workflows.
          const { model, effort, fast } = settings();
          // Mention runs use Codex's own image generation, billed to the host's Codex sign-in, so it is switched on explicitly.
          // Web search is set for the same reason, so the host's own Codex config cannot leave a board task without it: `live` reads the current web.
          // With an app (connector) allowed, every app Codex has is set explicitly, so none inherits an enable (LK-01). With none, the config is the lean one.
          const apps = boardTools && connectors?.allowed.length ? connectors : undefined;
          const policy = apps ? apps.allowed.map(connector => connector.id).sort().join(' ') : '';
          if (policy !== loaded) { threadId = undefined; tokens = undefined; }
          loaded = policy;
          const tools = boardTools && { project_doc_max_bytes: 0, web_search: 'live', features: { image_generation: true, ...(apps ? { apps: true } : {}) }, mcp_servers: { frames: { ...boardTools, default_tools_approval_mode: 'approve' } },
            ...(apps ? { apps: appSettings(apps.allowed, apps.denied) } : {}) };
          const options = { ...(model ? { model } : {}), ...(effort ? { model_reasoning_effort: effort } : {}), ...(fast ? { service_tier: 'priority' } : {}) };
          const config = tools || Object.keys(options).length ? { ...tools, ...options } : undefined;
          run.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
          const result = await runCodexTurn({
            async threadStarted(id) {
              if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Codex returned an invalid thread ID.');
              const folder = join(project, '.frames', 'codex-threads');
              await mkdir(folder, { recursive: true });
              await writeFileAtomic(join(folder, id), boardId);
              // The thread exists in Codex from here on, so a host that stops during this turn can still reconnect to it.
              if (id !== threadId) await bindings.set(agentId, { product: 'Codex', id, policy });
            },
            executable, prefix, cwd: project, resumeId: threadId, prompt, config, timeoutMs, run, developerInstructions: instructions,
            skillRoots: boardTools && guides ? [guides.skills] : undefined, usageBefore: threadId ? tokens : undefined,
          });
          if (!('threadId' in result)) {
            if (result.status === 'failed' && result.code === 'session_unavailable') { threadId = undefined; tokens = undefined; await bindings.set(agentId, undefined); }
            return result;
          }
          threadId = result.threadId;
          tokens = result.tokens ?? tokens;
          await bindings.set(agentId, { product: 'Codex', id: threadId, policy, ...(tokens ? { tokens } : {}) });
          // Codex reports no refused tools: with approvalPolicy `never` it denies the command itself and says so in its reply.
          return { reply: result.reply, denied: false };
        },
      });
    },
  };
}

/** Only the allowed apps are on, approved to run unattended like the board tools; every other app is off by name and by default. */
function appSettings(allowed: Connector[], denied: Connector[]) {
  return {
    _default: { enabled: false },
    ...Object.fromEntries(denied.map(connector => [connector.id, { enabled: false }])),
    ...Object.fromEntries(allowed.map(connector => [connector.id, { enabled: true, default_tools_approval_mode: 'approve' }])),
  };
}
