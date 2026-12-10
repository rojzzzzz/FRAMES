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
import type { RunLog } from './run-records.ts';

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
        async turn(prompt, boardTools, timeout, run) {
          // Board tools for this run only: the agent's own configuration and permission rules stay as they are.
          const { model, effort, fast } = settings();
          run.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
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
          run.mark('process');
          const exec = command && await runClaude(command, prefix, project, resuming ? '--resume' : '--session-id', id, prompt, extra, timeout, event => observe(event, run), log);
          if (!exec || exec.error?.code === 'ENOENT') {
            return failure('runtime_unavailable', 'Install Claude Code and make claude available on the host PATH.');
          }
          if (exec.error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            run.agentError({ category: 'output_too_large', message: 'Claude Code printed more than FRAMES reads.' });
            return failure('runtime_error', 'Claude Code could not complete the request. Check the host CLI and sign-in.');
          }
          if (exec.error?.killed) return failure('runtime_timeout', 'Claude Code did not finish in time.');
          // The answer is the last line of the event stream: the `result` event.
          const result = lastResult(exec.output, error => log.error('reading the answer of Claude Code', error));
          if (!record(result) || result.type !== 'result' || result.session_id !== id) {
            run.agentError({ category: 'no_result', message: exec.stderr });
            if (!resuming) return failure('runtime_error', 'Claude Code did not return a result for this session. Check the host CLI and sign-in.');
            sessionId = undefined;
            return failure('session_unavailable', 'Claude Code could not resume the board session. The next request starts a new one.');
          }
          sessionId = id;
          const reply = typeof result.result === 'string' ? result.result.trim() : '';
          const denied = Array.isArray(result.permission_denials) && result.permission_denials.length > 0;
          report(result, run);
          if (!denied && (exec.error || result.is_error !== false || !reply)) {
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

function runClaude(
  executable: string, prefix: string[], cwd: string, binding: '--resume' | '--session-id', id: string, prompt: string, extra: string[] = [], timeout = 120_000,
  onEvent: (event: Record<string, unknown>) => void, log: HostLog,
) {
  return new Promise<{ error: ExecException | null; output: string; stderr: string }>(resolve => {
    // The event stream of a mention that opens many tools is long; each event is also read as it arrives.
    const child = execFile(executable, [
      ...prefix, '--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', binding, id, ...extra,
    ], { cwd, timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, output, stderr) => resolve({ error, output, stderr }));
    let pending = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      pending += chunk;
      for (let newline = pending.indexOf('\n'); newline !== -1; newline = pending.indexOf('\n')) {
        const event = parseLine(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        // Reading the stream for the record must never stop the run it observes.
        if (event) try { onEvent(event); } catch (error) { log.error('reading an event of Claude Code', error, { opaque: true }); }
      }
    });
    // A startup failure can close stdin before the prompt arrives. execFile reports the failure.
    child.stdin?.on('error', () => {});
    child.stdin?.end(prompt);
  });
}

function parseLine(line: string): Record<string, unknown> | undefined {
  try { const event: unknown = JSON.parse(line); return record(event) ? event : undefined; } catch { return undefined; }
}

function lastResult(output: string, fail: (error: unknown) => void): unknown {
  const lines = output.split('\n').filter(line => line.trim());
  const found = lines.map(parseLine).findLast(event => event?.type === 'result');
  if (!found && lines.length) fail(new SyntaxError('Claude Code sent no result event.'));
  return found;
}

/** What a line of the event stream tells the run record as it happens: the model, the first output and each tool Claude Code uses. */
function observe(event: Record<string, unknown>, run: RunLog) {
  if (event.type === 'system' && event.subtype === 'init' && typeof event.model === 'string') run.applied({ model: event.model });
  if (event.type === 'rate_limit_event' && record(event.rate_limit_info) && record(event.rate_limit_info.unifiedWindows)) {
    const minutes: Record<string, number> = { five_hour: 300, seven_day: 10_080 };
    run.rateLimits(Object.entries(event.rate_limit_info.unifiedWindows).flatMap(([window, state]) => record(state) ? [{
      window, ...(typeof state.utilization === 'number' ? { usedPercent: Math.round(state.utilization * 100) } : {}),
      ...(minutes[window] ? { windowMinutes: minutes[window] } : {}), ...(typeof state.resetsAt === 'number' ? { resetsAt: state.resetsAt } : {}),
    }] : []));
  }
  if (event.type !== 'assistant' || !record(event.message) || !Array.isArray(event.message.content)) return;
  run.mark('firstOutput');
  for (const part of event.message.content as unknown[]) {
    if (!record(part) || part.type !== 'tool_use' || typeof part.name !== 'string') continue;
    const detail = describeInput(part.input);
    // FRAMES's own board tools reach the host, which records them with their sizes and errors.
    if (part.name.startsWith('mcp__frames__')) continue;
    if (part.name === 'ToolSearch') run.step('toolSearch', part.name);
    else if (part.name === 'Skill' && record(part.input) && typeof part.input.skill === 'string') run.step('guide', part.input.skill.replace(/^.*:/, ''));
    else run.step('native', part.name, detail);
  }
}

/** The one field of a tool's input that says what it works on: a file, a command or a search. Never the content it writes. */
function describeInput(input: unknown): string | undefined {
  if (!record(input)) return undefined;
  for (const key of ['file_path', 'command', 'pattern', 'path', 'url', 'query']) if (typeof input[key] === 'string') return input[key];
}

/** What the final `result` event reports: spend, speed, refused tools and, for a failed turn, Claude Code's own error. */
function report(result: Record<string, unknown>, run: RunLog) {
  const usage = record(result.usage) ? result.usage : {};
  const number = (value: unknown) => typeof value === 'number' ? value : undefined;
  run.usage({
    inputTokens: number(usage.input_tokens), cacheReadTokens: number(usage.cache_read_input_tokens), cacheWriteTokens: number(usage.cache_creation_input_tokens),
    outputTokens: number(usage.output_tokens), costUsd: number(result.total_cost_usd), turns: number(result.num_turns),
    agentDurationMs: number(result.duration_ms), apiDurationMs: number(result.duration_api_ms),
  });
  if (typeof result.fast_mode_state === 'string') {
    run.applied({ speed: result.fast_mode_state, ...(typeof result.fast_mode_disabled_reason === 'string' ? { speedReason: result.fast_mode_disabled_reason } : {}) });
  }
  if (Array.isArray(result.permission_denials)) {
    for (const denial of result.permission_denials as unknown[]) {
      if (record(denial) && typeof denial.tool_name === 'string') run.step('denied', denial.tool_name, describeInput(denial.tool_input));
    }
  }
  if (result.is_error === true) {
    run.agentError({
      ...(typeof result.subtype === 'string' && result.subtype !== 'success' ? { category: result.subtype } : {}),
      ...(typeof result.api_error_status === 'number' || typeof result.api_error_status === 'string' ? { status: result.api_error_status } : {}),
      ...(typeof result.result === 'string' ? { message: result.result } : {}),
    });
  }
}
