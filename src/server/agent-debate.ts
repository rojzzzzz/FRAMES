import { MAX_QUESTION_LENGTH, type Tone } from '../domain/debate.ts';
import { choice, id, object, string, type Schema } from './agent-schema.ts';
import { invalid } from './agent-write-common.ts';

/** The tool that lets an agent start a debate a person asked for. FRAMES runs it, so the agent only says what to debate. */
export const debateTools: Record<'start_debate', { description: string; inputSchema: Schema }> = {
  start_debate: {
    description: 'Start a debate with another agent that FRAMES runs, with a vote. Call this when someone asks you to debate or argue a question with another agent; never argue it in the chat. Mentioning a debate is not a request. Send the message’s taskId and the question; name the opponent when several agents are connected; send tone only if the person said joke or serious. Then end with at most one short line.',
    inputSchema: object({
      taskId: id,
      question: string(MAX_QUESTION_LENGTH, { codePoints: true }),
      opponent: string(80),
      tone: choice(['joke', 'serious']),
    }, ['question']),
  },
};

/** What a checked `start_debate` call asks for. */
export type DebateAsk = { question: string; opponent?: string; tone?: Tone };

/** The question, opponent and tone of a call that passed its schema. */
export function debateAsk(args: unknown): DebateAsk {
  const { question, opponent, tone } = args as { question: string; opponent?: string; tone?: Tone };
  const trimmed = question.replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(trimmed)) invalid('arguments/question', 'say what to debate');
  return { question: trimmed, ...(opponent?.trim() ? { opponent: opponent.trim().replace(/^@/, '') } : {}), ...(tone ? { tone } : {}) };
}

/** Starts the debate for the task, or says why it cannot. A message that already has a debate gets that one back. */
type DebateStart = { refused: { status: number; code: string; message: string; path?: string } }
  | { debate: { id: string; agents: string[]; tone: Tone | null }; started: boolean };
export type StartDebate = (taskId: string, ask: DebateAsk) => DebateStart | Promise<DebateStart>;
