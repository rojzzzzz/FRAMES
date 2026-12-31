import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentOutcome, AgentSession } from './agent-sessions.ts';
import type { ConnectorUse } from '../domain/connectors.ts';
import { isRecord as record } from '../domain/validation.ts';
import { listGuides } from './guides.ts';
import { noRun, type RunLog } from './run-records.ts';
import { contextJson } from './mention-context.ts';
import { AgentFeedback } from './agent-feedback.ts';
import { debatePrompt, isDebatePayload } from './debate-prompt.ts';
import { framesMcpForAgent, isMentionPayload, MENTION_TIMEOUT_MS, mentionPrompt, standingMentionRules, type MentionRulesMode, type FramesMcpCommand } from './mention-prompt.ts';
import type { Lane } from './agent-bindings.ts';

/** What one agent turn returns: its final reply and whether it refused a tool request, or a failure. */
export type TurnResult = { reply: string; denied: boolean } | AgentOutcome;

/**
 * One turn in the agent's board session. `boardTools` starts `frames mcp` for this turn only and
 * the adapter approves those tools and, unless `lane` is `offline`, web search, and nothing else (ADR 0004). An `offline` turn can
 * neither search, open a page, run a command nor write a file. Each lane has its own session. A session the adapter cannot resume fails
 * with `session_unavailable`, and the adapter starts a new one on the next turn.
 */
export type AgentTurn = (prompt: string, boardTools: FramesMcpCommand | undefined, timeoutMs: number | undefined, run: RunLog, lane: Lane,
  instructions?: string, connectors?: ConnectorUse) => Promise<TurnResult>;

/** The file the `write` smoke test asks the agent to create with its own file tool. */
export type SmokeFixture = { name: string; content: string; writePrompt: string };

const prompts = {
  discussion: 'For this FRAMES discussion, invent a token consisting of FRAME- followed by exactly eight random alphanumeric characters. Reply with only that token. Do not use tools or modify files.',
  resume: 'Reply with only the FRAME token you gave in your previous discussion reply. If you cannot find it in this conversation, reply "No previous token." Do not use tools or modify files.',
};
const scenarios = ['discussion', 'resume', 'write'] as const;

/** A debate turn reads a little and answers briefly. */
const DEBATE_TURN_TIMEOUT_MS = 5 * 60_000;
const failed = (code: string, explanation: string): AgentOutcome => ({ status: 'failed', code, explanation });

/**
 * Runs mentions and smoke tests on one agent's board session through the adapter's `turn`.
 * A mention runs with the board tools; the smoke tests check that the session remembers
 * a discussion and that the agent can write a project file.
 */
export function runtimeSession({ label, name, project, fixture, mcpCommand, turn, mentionRules = 'message', imageGeneration = false }: {
  /** The product recorded in run diagnostics, such as "Codex". */
  label: string;
  /** The agent's participant name on the board. */
  name: string;
  project: string;
  fixture: SmokeFixture;
  /** How the agent starts `frames mcp`. Without it, mentions fail as unavailable. */
  mcpCommand?: FramesMcpCommand | undefined;
  turn: AgentTurn;
  mentionRules?: MentionRulesMode;
  imageGeneration?: boolean;
}): AgentSession {
  let token: string | undefined;

  /** One turn, with `run` told how big the request is before the agent sees it. */
  async function sessionTurn(run: RunLog, lane: Lane, prompt: string, contextChars: number, boardTools?: FramesMcpCommand, timeoutMs?: number,
    origin?: string, instructions?: string, connectors?: ConnectorUse) {
    run.request({ product: label, ...(origin ? { origin } : {}), instructionChars: prompt.length + (instructions?.length ?? 0) - contextChars, contextChars });
    const feedback = new AgentFeedback(run);
    const response = await turn(prompt, boardTools, timeoutMs, feedback.run, lane, instructions, connectors);
    const result = 'status' in response ? feedback.result(response, name) : response;
    if ('status' in result && result.status === 'failed' && result.code === 'session_unavailable') token = undefined;
    return result;
  }

  return {
    async run(payload, { run = noRun, connectors, requester, web = requester === 'host', peers }) {
      const lane: Lane = !web ? 'offline' : requester === 'host' ? 'host' : 'guest';
      // One turn of a debate: the host asked for it, and it answers with the JSON FRAMES places on the board.
      if (isDebatePayload(payload)) {
        if (!mcpCommand) return failed('capability_unavailable', `FRAMES board tools are not configured for ${name}.`);
        const result = await sessionTurn(run, lane, debatePrompt(payload, web), JSON.stringify(payload).length, framesMcpForAgent(mcpCommand, name), DEBATE_TURN_TIMEOUT_MS, 'debate', undefined, connectors);
        if ('status' in result) return result;
        if (result.denied) return failed('permission_denied', `${name} denied a tool request.`);
        return result.reply ? { status: 'completed', explanation: result.reply } : failed('runtime_error', `${name} finished without a reply.`);
      }
      if (isMentionPayload(payload)) {
        if (!mcpCommand) return failed('capability_unavailable', `FRAMES board tools are not configured for ${name}.`);
        const origin = record(payload.origin) && typeof payload.origin['type'] === 'string' ? payload.origin['type'] : 'board';
        const prompt = mentionPrompt(payload, await listGuides(), mentionRules, connectors, web, { imageGeneration, peers });
        const result = await sessionTurn(run, lane, prompt, contextJson(payload).length, framesMcpForAgent(mcpCommand, name), MENTION_TIMEOUT_MS, origin, mentionRules === 'system' ? standingMentionRules : undefined, connectors);
        if ('status' in result) return result;
        // Keep what the agent said: it may have answered the rest of the request.
        if (result.denied) return failed('permission_denied', `${result.reply ? result.reply + '\n\n' : ''}${name} denied a tool request.`);
        return result.reply ? { status: 'completed', explanation: result.reply } : failed('runtime_error', `${name} finished without a reply.`);
      }
      const scenario = record(payload) && Object.keys(payload).length === 1 ? scenarios.find(item => item === payload['scenario']) : undefined;
      if (!scenario) return failed('capability_unavailable', `Choose a supported ${name} smoke test.`);
      if (scenario === 'resume' && !token) return failed('session_unavailable', `Run the ${name} discussion test first.`);
      const path = join(project, fixture.name);
      if (scenario === 'write' && await fixtureExists(path)) return failed('fixture_exists', 'The smoke test file already exists.');
      const result = await sessionTurn(run, lane, scenario === 'write' ? fixture.writePrompt : prompts[scenario], 0);
      if ('status' in result) return result;
      if (result.denied) return failed('permission_denied', `${name} denied a tool request.`);
      if (scenario === 'write') {
        return await fixtureWritten(path, fixture.content)
          ? { status: 'completed', explanation: `Created ${fixture.name}.` }
          : failed('write_not_completed', `${name} did not create the expected smoke test file.`);
      }
      if (scenario === 'discussion') {
        if (!/^FRAME-[A-Za-z0-9]{8}$/.test(result.reply)) return failed('unexpected_reply', `${name} did not reply with a discussion token.`);
        token = result.reply;
      }
      if (result.reply !== token) return failed('unexpected_reply', `${name} did not recall the previous discussion token.`);
      return { status: 'completed', explanation: result.reply };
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

/** The fixture is a regular file holding exactly its content and one line ending. */
async function fixtureWritten(path: string, content: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > Buffer.byteLength(content) + 2) return false;
    const written = await readFile(path, 'utf8');
    return written === content + '\n' || written === content + '\r\n';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
