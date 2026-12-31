import { HostLog } from './host-log.ts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentAdapter, AgentOutcome } from './agent-sessions.ts';
import { isRecord as record } from '../domain/validation.ts';
import { runtimeSession } from './agent-runtime-session.ts';
import type { FramesMcpCommand, MentionRulesMode } from './mention-prompt.ts';
import type { ModelChoice, RunSettings } from './agent-settings.ts';
import type { GuideFolders } from './guides.ts';
import type { RunLog } from './run-records.ts';
import { AgentBindings, sessionKey, type Lane } from './agent-bindings.ts';
import type { Connector, ConnectorUse } from '../domain/connectors.ts';

const fixtureName = 'frames-claude-smoke.md';
const fixtureContent = '# FRAMES Claude Code smoke';
const fixture = {
  name: fixtureName,
  content: fixtureContent,
  writePrompt: `For this explicit FRAMES smoke test, use the native Write tool to create ${fixtureName} in the current project with exactly "${fixtureContent}" followed by a newline. Only create it if absent. If Write is denied, stop without trying other tools. Report the result briefly.`,
};

/**
 * The tools of a claude.ai connector are named `mcp__claude_ai_` and its name, with anything but letters, digits, `_` and `-` made `_`.
 * Claude Code may also fold runs of `_` into one and trim them from the ends, so a denial names both spellings and an approval only the folded one.
 */
const connectorTools = (connector: Connector) => {
  const name = `claude_ai_${connector.name.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return { approve: `mcp__${name.replace(/_+/g, '_').replace(/^_|_$/g, '')}`, deny: [...new Set([`mcp__${name}`, `mcp__${name.replace(/_+/g, '_').replace(/^_|_$/g, '')}`])] };
};

/**
 * Claude Code tools no board task uses, denied for every board launch (docs/measurements/lk-claude-launch-breakdown.md, lk-14.md):
 * its claude.ai publishing tools (about 13k tokens a turn, and an account feature a board agent should reach only as an allowed
 * connector), the tools that schedule or push work outside the session (cron, wake-ups, remote triggers, notifications, design sync
 * and code-review findings, about 2.6k), and the subagent tools: `Task` with the agent list it carries, and `ListAgents` and `SendMessage`
 * (about 3.7k). No run record shows any of these called. `TaskStop` stays, because it stops a background `Bash`. Read, Write, Edit,
 * Glob, Grep, Bash, Skill, ToolSearch and the rest stay: the file and search tools a board task may need, and the ones agents called.
 */
const UNUSED_TOOLS = [
  'Artifact', 'ArtifactComments', 'ArtifactData', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'RemoteTrigger', 'PushNotification',
  'DesignSync', 'ReportFindings', 'Task', 'ListAgents', 'SendMessage',
];

/**
 * The web tools a board task uses without asking: `WebSearch` to search, `WebFetch` to read a page. `--permission-prompts none` refuses
 * every tool that is not approved here (docs/measurements/lk-21.md). `WebFetch` refuses `localhost` and upgrades `http` to `https`, so it
 * does not reach the host's local API.
 */
const WEB_TOOLS = ['WebSearch', 'WebFetch'];

/**
 * Denied for a request without the web: the web tools; every shell, since a command can open a page and the project's own permission
 * rules may approve one; and every tool that writes files, since a file in the project can load a hook or turn the host's switches.
 * A denial beats any rule that allows the tool.
 */
const OFFLINE_DENIED = [...WEB_TOOLS, 'Bash', 'PowerShell', 'Monitor', 'Edit', 'Write', 'NotebookEdit', 'SavePlugin', 'EnterWorktree'];

/**
 * The only built-in tools a request without the web has, so one Claude Code adds later is off until listed here. The denials above
 * still apply.
 */
const OFFLINE_TOOLS = ['Read', 'Glob', 'Grep', 'Skill', 'ToolSearch'];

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
 * `guides` is where FRAMES installed its guides, loaded as a plugin for mentions, and `denyPowerShell` drops the `PowerShell` tool
 * (about 3.9k tokens a turn) on a host where Claude Code has `Bash` instead; without Git Bash it is the only shell.
 */
export function claudeCodeAgent(
  project: string, executable?: string, prefix: string[] = [], mcpCommand?: FramesMcpCommand, settings: RunSettings = () => ({}),
  guides?: GuideFolders, log = new HostLog(), mentionRules: MentionRulesMode = 'message', denyPowerShell = false,
): AgentAdapter {
  const bindings = new AgentBindings(project, log);
  return {
    async open({ name, agentId }) {
      /**
       * The session this agent had before the host restarted, if Claude Code still has it, and the connectors its last turn could use.
       * A session that used other connectors is not resumed for a request with different ones.
       */
      const keptSession = async (lane: Lane) => {
        const key = sessionKey(agentId, lane), kept = await bindings.get(key, 'Claude Code');
        return { key, sessionId: kept?.id, loaded: kept?.policy ?? '' };
      };
      const sessions = { host: await keptSession('host'), guest: await keptSession('guest'), offline: await keptSession('offline') };
      return runtimeSession({
        label: 'Claude Code', name, project, fixture, mcpCommand, mentionRules,
        /** One Claude Code turn in this board session. A session it cannot resume is dropped, so the next turn starts a new one. */
        async turn(prompt, boardTools, timeout, run, lane, instructions, connectors) {
          // Board tools for this run only: the agent's own configuration and permission rules stay as they are.
          const { model, effort, fast } = settings();
          run.asked({ ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) });
          // With a connector allowed, Claude Code loads its claude.ai connectors but only the allowed ones (`allowedMcpServers`, LK-01); the
          // others are denied by address and by tool name. With none, the run is exactly the lean one below.
          const allowed = boardTools && connectors?.allowed.length ? connectors : undefined;
          const policy = allowed ? allowed.allowed.map(connector => connector.id).sort().join(' ') : '';
          const session = sessions[lane], web = lane !== 'offline';
          if (policy !== session.loaded) session.sessionId = undefined;
          session.loaded = policy;
          const overlay = {
            ...(fast ? { fastMode: true } : {}),
            // Claude Code's bundled skills (slides, loop, claude-api and so on) are listed on every turn for about 2.9k tokens.
            // The guides are the plugin's own skills and still load.
            ...(boardTools ? { disableBundledSkills: true } : {}),
            ...(allowed ? { allowedMcpServers: [{ serverName: 'frames' }, ...allowed.allowed.map(connector => ({ serverUrl: connector.id }))],
              deniedMcpServers: allowed.denied.map(connector => ({ serverUrl: connector.id })) } : {}),
          };
          const denied = [...new Set([
            ...(boardTools ? [...(allowed?.denied.flatMap(connector => connectorTools(connector).deny) ?? []), ...UNUSED_TOOLS, ...(denyPowerShell ? ['PowerShell'] : [])] : []),
            ...(web ? [] : OFFLINE_DENIED),
          ])];
          const extra = [
            ...(instructions ? ['--append-system-prompt', instructions] : []),
            // The guides load for this run only, as a plugin from FRAMES's own folder: no user or project skills change.
            ...(boardTools && guides ? ['--plugin-dir', guides.plugin] : []),
            // A mention sees FRAMES's board tools and guides plus the project's own settings, not the host's personal MCP servers,
            // plugins and skills: they cost about 25k tokens per turn (RS-01). The project's `.claude/settings.json` and
            // `.claude/settings.local.json`, `--settings` and `--plugin-dir` still apply.
            ...(boardTools && !allowed ? ['--strict-mcp-config'] : []),
            ...(boardTools ? ['--setting-sources', 'project,local'] : []),
            ...(boardTools ? ['--mcp-config', JSON.stringify({ mcpServers: { frames: { ...boardTools, alwaysLoad: true } } }), '--allowedTools', ['mcp__frames', ...(web ? WEB_TOOLS : []), ...(allowed?.allowed.map(connector => connectorTools(connector).approve) ?? [])].join(',')] : []),
            ...(web ? [] : ['--tools', OFFLINE_TOOLS.join(',')]),
            ...(denied.length ? ['--disallowedTools', denied.join(',')] : []),
            ...(model ? ['--model', model] : []),
            ...(effort ? ['--effort', effort] : []),
            // Fast mode, the bundled skills and the connector allowlist are Claude Code settings, applied to this run only.
            ...(Object.keys(overlay).length ? ['--settings', JSON.stringify(overlay)] : []),
          ];
          const command = executable ?? await findClaude(log);
          const resuming = session.sessionId !== undefined;
          const id = session.sessionId ?? randomUUID();
          run.mark('process');
          const exec = command && await runClaude(command, prefix, project, resuming ? '--resume' : '--session-id', id, prompt, extra, timeout, event => observe(event, run), log);
          if (!exec || exec.error?.code === 'ENOENT') {
            return failure('runtime_unavailable', `${name} could not start. Install Claude Code and make claude available on the host PATH.`);
          }
          if (exec.error?.killed) return failure('runtime_timeout', `${name} did not finish in time.`);
          // The answer is the `result` event at the end of the event stream.
          const { result } = exec;
          if (!result || result['session_id'] !== id) {
            if (exec.events) log.error('reading the answer of Claude Code', new SyntaxError('Claude Code sent no result event for this session.'));
            run.agentError({ category: 'no_result', message: exec.stderr });
            if (!resuming) return failure('runtime_error', `${name} did not return a result for this session. Check the host CLI and sign-in.`);
            session.sessionId = undefined;
            await bindings.set(session.key, undefined);
            return failure('session_unavailable', `${name} could not resume the board session. The next request starts a new one.`);
          }
          session.sessionId = id;
          await bindings.set(session.key, { product: 'Claude Code', id, policy });
          const reply = typeof result['result'] === 'string' ? result['result'].trim() : '';
          const refused = Array.isArray(result['permission_denials']) && result['permission_denials'].length > 0;
          report(result, run);
          if (!refused && (exec.error || result['is_error'] !== false || !reply)) {
            return failure('runtime_error', `${name} could not complete the request. Check the host CLI and sign-in.`);
          }
          return { reply, denied: refused };
        },
      });
    },
  };
}

export async function findClaude(log: HostLog) {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  // Resolve against the host PATH before switching to the project directory.
  for (const directory of (process.env['PATH'] ?? '').split(delimiter)) {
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

/** The longest line of the event stream FRAMES reads; a longer one is skipped. */
const MAX_LINE = 16 * 1024 * 1024;

/**
 * Runs Claude Code and reads its event stream line by line as it arrives. Nothing but the `result` event and the end of stderr
 * is kept, however long the run prints; `onEvent` sees every other event once.
 */
function runClaude(
  executable: string, prefix: string[], cwd: string, binding: '--resume' | '--session-id', id: string, prompt: string, extra: string[] = [], timeout = 120_000,
  onEvent: (event: Record<string, unknown>) => void, log: HostLog,
) {
  return new Promise<{ error?: { code?: string | undefined; killed?: boolean; exitCode?: number | null }; result?: Record<string, unknown>; stderr: string; events: number }>(resolve => {
    const child = spawn(executable, [
      ...prefix, '--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', binding, id, ...extra,
    ], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let result: Record<string, unknown> | undefined;
    let stderr = '', events = 0, pending = '', skipping = false, killed = false, failed: NodeJS.ErrnoException | undefined, done = false;
    const read = (line: string) => {
      const event = parseLine(line);
      if (!event) return;
      events++;
      if (event['type'] === 'result') result = event;
      // Reading the stream for the record must never stop the run it observes.
      try { onEvent(event); } catch (error) { log.error('reading an event of Claude Code', error, { opaque: true }); }
    };
    const timer = setTimeout(() => { killed = true; child.kill(); }, timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      pending += chunk;
      for (let newline = pending.indexOf('\n'); newline !== -1; newline = pending.indexOf('\n')) {
        if (!skipping) read(pending.slice(0, newline));
        skipping = false;
        pending = pending.slice(newline + 1);
      }
      if (pending.length > MAX_LINE) { pending = ''; skipping = true; }
    });
    // Only the end of stderr: it says why Claude Code died, and a chatty run must not grow it.
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-4000); });
    const finish = (exitCode: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (pending.trim() && !skipping) read(pending);
      const error = failed ? { code: failed.code } : killed ? { killed: true } : exitCode ? { exitCode } : undefined;
      resolve({ ...(error ? { error } : {}), ...(result ? { result } : {}), stderr, events });
    };
    child.once('error', error => { failed = error; finish(null); });
    child.once('close', code => finish(code));
    // A startup failure can close stdin before the prompt arrives; the exit reports the failure.
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

function parseLine(line: string): Record<string, unknown> | undefined {
  try { const event: unknown = JSON.parse(line); return record(event) ? event : undefined; } catch { return undefined; }
}

/** What a line of the event stream tells the run record as it happens: the model, the first output and each tool Claude Code uses. */
function observe(event: Record<string, unknown>, run: RunLog) {
  if (event['type'] === 'system' && event['subtype'] === 'init' && typeof event['model'] === 'string') run.applied({ model: event['model'] });
  if (event['type'] === 'rate_limit_event' && record(event['rate_limit_info']) && record(event['rate_limit_info']['unifiedWindows'])) {
    const minutes: Record<string, number> = { five_hour: 300, seven_day: 10_080 };
    run.rateLimits(Object.entries(event['rate_limit_info']['unifiedWindows']).flatMap(([window, state]) => record(state) ? [{
      window, ...(typeof state['utilization'] === 'number' ? { usedPercent: Math.round(state['utilization'] * 100) } : {}),
      ...(minutes[window] ? { windowMinutes: minutes[window] } : {}), ...(typeof state['resetsAt'] === 'number' ? { resetsAt: state['resetsAt'] } : {}),
    }] : []));
  }
  if (event['type'] !== 'assistant' || !record(event['message']) || !Array.isArray(event['message']['content'])) return;
  run.mark('firstOutput');
  for (const part of event['message']['content'] as unknown[]) {
    if (!record(part) || part['type'] !== 'tool_use' || typeof part['name'] !== 'string') continue;
    const detail = describeInput(part['input']);
    // FRAMES's own board tools reach the host, which records them with their sizes and errors.
    if (part['name'].startsWith('mcp__frames__')) continue;
    run.activity?.('project');
    if (part['name'] === 'ToolSearch') run.step('toolSearch', part['name']);
    else if (part['name'] === 'Skill' && record(part['input']) && typeof part['input']['skill'] === 'string') run.step('guide', part['input']['skill'].replace(/^.*:/, ''));
    else run.step('native', part['name'], detail);
  }
}

/** The one field of a tool's input that says what it works on: a file, a command or a search. Never the content it writes. */
function describeInput(input: unknown): string | undefined {
  if (!record(input)) return undefined;
  for (const key of ['file_path', 'command', 'pattern', 'path', 'url', 'query']) if (typeof input[key] === 'string') return input[key];
}

/** What the final `result` event reports: spend, speed, refused tools and, for a failed turn, Claude Code's own error. */
function report(result: Record<string, unknown>, run: RunLog) {
  const usage = record(result['usage']) ? result['usage'] : {};
  const number = (value: unknown) => typeof value === 'number' ? value : undefined;
  run.usage({
    inputTokens: number(usage['input_tokens']), cacheReadTokens: number(usage['cache_read_input_tokens']), cacheWriteTokens: number(usage['cache_creation_input_tokens']),
    outputTokens: number(usage['output_tokens']), costUsd: number(result['total_cost_usd']), turns: number(result['num_turns']),
    agentDurationMs: number(result['duration_ms']), apiDurationMs: number(result['duration_api_ms']),
  });
  if (typeof result['fast_mode_state'] === 'string') {
    run.applied({ speed: result['fast_mode_state'], ...(typeof result['fast_mode_disabled_reason'] === 'string' ? { speedReason: result['fast_mode_disabled_reason'] } : {}) });
  }
  if (Array.isArray(result['permission_denials'])) {
    for (const denial of result['permission_denials'] as unknown[]) {
      if (record(denial) && typeof denial['tool_name'] === 'string') run.step('denied', denial['tool_name'], describeInput(denial['tool_input']));
    }
  }
  if (result['is_error'] === true) {
    run.agentError({
      ...(typeof result['subtype'] === 'string' && result['subtype'] !== 'success' ? { category: result['subtype'] } : {}),
      ...(typeof result['api_error_status'] === 'number' || typeof result['api_error_status'] === 'string' ? { status: result['api_error_status'] } : {}),
      ...(typeof result['result'] === 'string' ? { message: result['result'] } : {}),
    });
  }
}
