import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFileAtomic } from './replace-file.ts';
import { runCodexTurn, type TokenTotals } from './codex-app-server.ts';
import type { AgentAdapter } from './agent-sessions.ts';
import { runtimeSession } from './agent-runtime-session.ts';
import { AgentBindings, sessionKey, type Lane } from './agent-bindings.ts';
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
 * What a thread without the web runs without, besides web search: the shell and everything in the host's Codex that can open a page on
 * its own. The shell goes because Codex's Windows sandbox leaves addresses on this PC open to commands, the board's own among them,
 * where any caller counts as the host (docs/measurements/lk-22.md). `view_image` goes because it opens a Windows network path, and
 * any image on this PC. `runCodexTurn` also turns off the host's MCP servers.
 */
const OFFLINE_FEATURES = {
  shell_tool: false, unified_exec: false, apps: false, plugins: false, browser_use: false, browser_use_external: false, browser_use_full_cdp_access: false,
  computer_use: false, in_app_browser: false, standalone_web_search: false, view_image: false,
};

/**
 * Runs Codex through its App Server in the project. `mcpCommand` starts `frames mcp` for mention tasks,
 * `settings` gives the host's current choices for each turn, and `guides` is where FRAMES installed its guides,
 * added as a skill root for mentions.
 */
export function codexAgent(project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand, settings: RunSettings = () => ({}), guides?: GuideFolders, mentionRules: MentionRulesMode = 'message'): AgentAdapter {
  const bindings = new AgentBindings(project);
  const imageGeneration = true;
  return {
    imageGeneration,
    async open({ name, boardId, agentId }) {
      /**
       * The thread this agent had before the host restarted, if Codex still has it, and the apps its last turn could use.
       * A thread that used other apps is not resumed for a request with different ones.
       */
      const keptThread = async (lane: Lane) => {
        const key = sessionKey(agentId, lane), kept = await bindings.get(key, 'Codex');
        return { key, threadId: kept?.id, tokens: kept?.tokens as TokenTotals | undefined, loaded: kept?.policy ?? '' };
      };
      const threads = { host: await keptThread('host'), guest: await keptThread('guest'), offline: await keptThread('offline') };
      return runtimeSession({
        label: 'Codex', name, project, fixture, mcpCommand, mentionRules, imageGeneration,
        async turn(prompt, boardTools, timeoutMs, run, lane, instructions, connectors) {
          // Board tools for this thread only, approved like Claude Code's `mcp__frames` rule.
          // Load project guidance on demand so board requests do not inherit repository workflows.
          const { model, effort, fast } = settings();
          const web = lane !== 'offline';
          // Mention runs use Codex's own image generation, billed to the host's Codex sign-in, so it is switched on explicitly.
          // Web search is set for the same reason, so the host's own Codex config decides neither way: `live` reads the current web, and a request
          // without the web gets `disabled`.
          // With an app (connector) allowed, every app Codex has is set explicitly, so none inherits an enable (LK-01). With none, the config is the lean one.
          const apps = boardTools && connectors?.allowed.length ? connectors : undefined;
          const policy = apps ? apps.allowed.map(connector => connector.id).sort().join(' ') : '';
          const thread = threads[lane];
          if (policy !== thread.loaded) { thread.threadId = undefined; thread.tokens = undefined; }
          thread.loaded = policy;
          const features = { ...(boardTools ? { image_generation: imageGeneration } : {}), ...(web ? {} : OFFLINE_FEATURES), ...(apps ? { apps: true } : {}) };
          const tools = {
            ...(boardTools ? { project_doc_max_bytes: 0, mcp_servers: { frames: { ...boardTools, default_tools_approval_mode: 'approve' } } } : {}),
            ...(boardTools || !web ? { web_search: web ? 'live' : 'disabled', features } : {}),
            ...(apps ? { apps: appSettings(apps.allowed, apps.denied) } : {}),
          };
          const options = { ...(model ? { model } : {}), ...(effort ? { model_reasoning_effort: effort } : {}), ...(fast ? { service_tier: 'priority' } : {}) };
          const config = Object.keys(tools).length || Object.keys(options).length ? { ...tools, ...options } : undefined;
          run.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
          const result = await runCodexTurn({
            async threadStarted(id) {
              if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Codex returned an invalid thread ID.');
              const folder = join(project, '.frames', 'codex-threads');
              await mkdir(folder, { recursive: true });
              await writeFileAtomic(join(folder, id), boardId);
              // The thread exists in Codex from here on, so a host that stops during this turn can still reconnect to it.
              if (id !== thread.threadId) await bindings.set(thread.key, { product: 'Codex', id, policy });
            },
            name, executable, prefix, cwd: project, resumeId: thread.threadId, prompt, config, timeoutMs, run, developerInstructions: instructions,
            skillRoots: boardTools && guides ? [guides.skills] : undefined, usageBefore: thread.threadId ? thread.tokens : undefined, offline: !web,
          });
          if (!('threadId' in result)) {
            if (result.status === 'failed' && result.code === 'session_unavailable') { thread.threadId = undefined; thread.tokens = undefined; await bindings.set(thread.key, undefined); }
            return result;
          }
          thread.threadId = result.threadId;
          thread.tokens = result.tokens ?? thread.tokens;
          await bindings.set(thread.key, { product: 'Codex', id: result.threadId, policy, ...(thread.tokens ? { tokens: thread.tokens } : {}) });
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
