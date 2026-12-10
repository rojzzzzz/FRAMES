import { HostLog } from './host-log.ts';
import { execFile, type ExecException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import { runtimeSession } from './agent-runtime-session.ts';
import type { FramesMcpCommand } from './mention-prompt.ts';
import type { ModelChoice, RunSettings } from './agent-settings.ts';
import type { GuideFolders } from './guides.ts';

const fixtureName = 'frames-claude-smoke.md';
const fixtureContent = '# FRAMES Claude Code smoke';
const fixture = {
  name: fixtureName,
  content: fixtureContent,
  writePrompt: `For this explicit FRAMES smoke test, use the native Write tool to create ${fixtureName} in the current project with exactly "${fixtureContent}" followed by a newline. Only create it if absent. If Write is denied, stop without trying other tools. Report the result briefly.`,
};

/** The reasoning levels Claude Code's `--effort` accepts. */
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The model aliases Claude Code's `--model` accepts; each follows the newest model of its family. */
export const CLAUDE_MODELS: ModelChoice[] = [
  { id: 'default', label: 'Default', efforts: CLAUDE_EFFORTS, fast: true },
  { id: 'opus', label: 'Opus', efforts: CLAUDE_EFFORTS, fast: true },
  { id: 'sonnet', label: 'Sonnet', efforts: CLAUDE_EFFORTS },
  { id: 'haiku', label: 'Haiku' },
];

const failure = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });

/**
 * Runs Claude Code headless in the project. `prefix` precedes the CLI arguments (for a script runtime),
 * `mcpCommand` starts `frames mcp` for mention tasks, `settings` gives the host's current choices for each turn,
 * and `guides` is where FRAMES installed its guides, loaded as a plugin for mentions.
 */
export function claudeCodeAgent(
  project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand, settings: RunSettings = () => ({}),
  guides?: GuideFolders, log = new HostLog(),
): AgentAdapter {
  return {
    async open({ name }) {
      let sessionId: string | undefined;
      return runtimeSession({
        label: 'Claude Code', name, project, fixture, mcpCommand,
        /** One Claude Code turn in this board session. A session it cannot resume is dropped, so the next turn starts a new one. */
        async turn(prompt, boardTools, timeout) {
          // Board tools for this run only: the agent's own configuration and permission rules stay as they are.
          const { model, effort, fast } = settings();
          const extra = [
            // The guides load for this run only, as a plugin from FRAMES's own folder: no user or project skills change.
            ...(boardTools && guides ? ['--plugin-dir', guides.plugin] : []),
            // A mention sees FRAMES's board tools and guides plus the project's own settings, not the host's personal MCP servers,
            // plugins and skills: they cost about 25k tokens per turn (RS-01). The project's `.claude/settings.json` and
            // `.claude/settings.local.json`, `--settings` and `--plugin-dir` still apply.
            ...(boardTools ? ['--strict-mcp-config', '--setting-sources', 'project,local'] : []),
            ...(boardTools ? ['--mcp-config', JSON.stringify({ mcpServers: { frames: boardTools } }), '--allowedTools', 'mcp__frames'] : []),
            ...(model ? ['--model', model] : []),
            ...(effort ? ['--effort', effort] : []),
            // Fast mode is a Claude Code setting, applied to this run only.
            ...(fast ? ['--settings', JSON.stringify({ fastMode: true })] : []),
          ];
          const command = executable ?? await findClaude(log);
          const resuming = sessionId !== undefined;
          const id = sessionId ?? randomUUID();
          const run = command && await runClaude(command, prefix, project, resuming ? '--resume' : '--session-id', id, prompt, extra, timeout);
          if (!run || run.error?.code === 'ENOENT') {
            return failure('runtime_unavailable', 'Install Claude Code and make claude available on the host PATH.');
          }
          if (run.error?.killed) return failure('runtime_timeout', 'Claude Code did not finish in time.');
          let result: unknown;
          try { result = JSON.parse(run.output); } catch (error) { log.error('reading the answer of Claude Code', error); }
          if (!record(result) || result.type !== 'result' || result.session_id !== id) {
            if (!resuming) return failure('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
            sessionId = undefined;
            return failure('session_unavailable', 'Claude Code could not resume the board session. The next request starts a new one.');
          }
          sessionId = id;
          const reply = typeof result.result === 'string' ? result.result.trim() : '';
          const denied = Array.isArray(result.permission_denials) && result.permission_denials.length > 0;
          if (!denied && (run.error || result.is_error !== false || !reply)) {
            return failure('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
          }
          return { reply, denied };
        },
      });
    },
  };
}

async function findClaude(log: HostLog) {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  // Resolve against the host PATH before switching to the project directory.
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, name);
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      // Most PATH entries lack the program; only an unexpected failure is worth a line.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') log.error('looking for Claude Code on the PATH', error);
    }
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
