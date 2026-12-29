import { createHash } from 'node:crypto';
import { BoardError, type Board } from '../domain/board.ts';
import { agentName, nameFormatProblem, nameKey } from '../domain/participants.ts';
import { agentBoardView, READ_LIMITS, storeSources, type ToolError, type ViewResult } from './agent-board-view.ts';
import { boardOutline, readObjects, searchBoard, readDocument, searchDocument, boardInfoProblem, readGuideProblem, readTools } from './agent-read-arguments.ts';
import { argumentMessage, publish, object, findProblem, type Schema } from './agent-schema.ts';
import type { ProjectStore } from './store.ts';
import { idPattern as requestId, isRecord as record } from '../domain/validation.ts';
import { validate, writeAgentTool, writeTools } from './agent-write.ts';
import { replyTools, suggestedOptions } from './agent-replies.ts';
import { debateAsk, debateTools, type StartDebate } from './agent-debate.ts';
import { WriteError, writeLimit } from './agent-write-common.ts';
import { listGuides, readGuide } from './guides.ts';
import { viewObject, viewRegion } from './agent-visual.ts';
import { regionAround } from '../domain/board-region.ts';
import { areaRegion } from '../domain/board-area.ts';
import { readArguments } from './agent-read-arguments.ts';

/** A tool result or an error, as the agent endpoint sends it. See docs/agent-tools.md. */
export type AgentReply = { status: number; body: unknown };
const failure = (status: number, code: string, message: string, details?: Record<string, unknown>): AgentReply =>
  ({ status, body: { error: { code, message: code === 'invalid_arguments' && typeof details?.['path'] === 'string' && !message.startsWith(`${details['path']}: `)
    ? argumentMessage(details['path'], message) : message, ...(details ? { details } : {}) } } });
const limits = { ...READ_LIMITS, writeItems: writeLimit };
const effectTools = {
  celebrate: { description: 'Celebrate good news with confetti for everyone on the board. Nothing is saved. One effect per board every 10 seconds.', inputSchema: object({}) },
  commiserate: { description: 'Send a hug with brief rain for everyone. Use for sad news; never rain on someone’s work unprompted. Nothing is saved. Shares the 10-second limit with celebrate.', inputSchema: object({}) },
};

/** The area circled for the message `id`, which `view_object` shows like an object. */
const circledArea = (board: Board, id: string) => board.discussions.flatMap(d => d.messages).find(message => message.id === id)?.area;

/** Tool definitions for `GET /api/agent/tools`, in the shape MCP lists them. */
export const AGENT_TOOLS: { name: string; description: string; inputSchema: Schema }[] =
  Object.entries({ ...readTools, ...writeTools, ...replyTools, ...debateTools, ...effectTools })
    .map(([name, { description, inputSchema }]) => ({ name, description, inputSchema: publish(inputSchema) }));

/** The participant an agent name always maps to on this board, ignoring letter case. */
export const agentId = (boardId: string, name: string) => `agent-${createHash('sha256').update(`${boardId}\n${nameKey(name)}`).digest('hex').slice(0, 32)}`;

export function agentProfile(board: Board, participantId: string, name: string) {
  return { name: agentName(board.participants, participantId, name), kind: 'agent' as const };
}

/**
 * Who the agent named `name` is on this board. An agent whose name a person already uses joins under a marked one;
 * a name no one may have is a problem unless the agent already joined with it.
 */
export function agentIdentity(board: Board, name: string):
  { participantId: string; profile: ReturnType<typeof agentProfile>; problem?: undefined } | { problem: string } {
  const participantId = agentId(board.id, name);
  const problem = board.participants[participantId] ? undefined : nameFormatProblem(name);
  return problem ? { problem } : { participantId, profile: agentProfile(board, participantId, name) };
}

/** Notes the options for the answer of the task, and says whether that task is one this agent is running now. */
export type OfferReplies = (taskId: string, options: string[]) => boolean;

function suggestReplies(call: Record<string, unknown>, revision: number, offer: OfferReplies | undefined): AgentReply {
  try {
    validate(replyTools.suggest_replies.inputSchema, call['arguments']);
    const options = suggestedOptions(call['arguments']), task = call['taskId'] ?? (call['arguments'] as { taskId?: unknown }).taskId;
    if (task !== undefined && (typeof task !== 'string' || !requestId.test(task))) return failure(400, 'invalid_arguments', 'send an ID of letters, digits, and _ . : -', { path: 'taskId' });
    if (typeof task !== 'string' || !offer?.(task, options)) {
      return failure(403, 'suggestion_refused', 'Offer quick replies only while answering a mention. Send that mention’s taskId.');
    }
    return success({ revision, suggestions: options });
  } catch (error) {
    if (error instanceof WriteError) return failure(error.status, error.code, error.message, error.details);
    throw error;
  }
}

async function startDebateTool(call: Record<string, unknown>, start: StartDebate | undefined): Promise<AgentReply> {
  try {
    validate(debateTools.start_debate.inputSchema, call['arguments']);
    const ask = debateAsk(call['arguments']), task = call['taskId'] ?? (call['arguments'] as { taskId?: unknown }).taskId;
    if (task !== undefined && (typeof task !== 'string' || !requestId.test(task))) return failure(400, 'invalid_arguments', 'send an ID of letters, digits, and _ . : -', { path: 'taskId' });
    const result = typeof task === 'string' ? await start?.(task, ask) : undefined;
    if (!result) return failure(403, 'debate_refused', 'Start a debate only while answering a person’s message. Send that message’s taskId.');
    if ('refused' in result) return failure(result.refused.status, result.refused.code, result.refused.message, result.refused.path ? { path: result.refused.path } : undefined);
    return success({ ...result, next: 'FRAMES runs the debate and its vote. Do not argue it yourself; end with at most one short line that mentions no one.' });
  } catch (error) {
    if (error instanceof WriteError) return failure(error.status, error.code, error.message, error.details);
    throw error;
  }
}

/** Runs one tool call from the agent named `name`. */
export async function callAgentTool(store: ProjectStore, name: string, call: unknown, offer?: OfferReplies, startDebate?: StartDebate): Promise<AgentReply> {
  const board = store.read();
  const identity = agentIdentity(board, name);
  if (identity.problem !== undefined) return failure(400, 'invalid_arguments', `X-Frames-Agent: ${identity.problem}`, { path: 'X-Frames-Agent' });
  const { participantId, profile } = identity;

  if (!record(call) || typeof call['requestId'] !== 'string' || !requestId.test(call['requestId'])) return failure(400, 'invalid_arguments', 'Send a requestId of letters, digits, and _ . : - (up to 128).', { path: 'requestId' });
  if (call['tool'] === 'celebrate' || call['tool'] === 'commiserate') {
    const problem = findProblem(effectTools[call['tool']].inputSchema, call['arguments'], 'arguments', { order: 'given' });
    if (problem) return failure(400, 'invalid_arguments', problem.say ?? 'Send an empty arguments object.', { path: problem.path });
    return success(store.effects.play(call['tool'] === 'celebrate' ? 'confetti' : 'rain', profile.name, undefined, undefined, JSON.stringify([participantId, call['requestId']]), board.revision));
  }
  const view = agentBoardView(board, storeSources(store), card => store.shared.read(card));
  if (call['tool'] === 'view_object') {
    const problem = readArguments('view_object', call['arguments']);
    if (problem) return reply(problem);
    const id = (call['arguments'] as { id: string }).id;
    const object = board.objects.find(item => item.id === id), area = circledArea(board, id);
    const region = area ? areaRegion(board, area) : regionAround(board, id);
    if (!region) return failure(404, 'not_found', 'No board object or connector named ' + id + '.');
    try { return success(object?.type === 'image' || object?.type === 'document' ? await viewObject(store, board, object) : await viewRegion(store, board, id, region, area?.points)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return failure(404, 'file_not_found', 'The card file is missing on the host.');
      return failure(503, 'render_unavailable', 'Could not render this view. Ensure Microsoft Edge is installed on the host and try again.');
    }
  }
  if (call['tool'] === 'board_info') {
    const problem = boardInfoProblem(call['arguments']);
    if (problem) return reply(problem);
    return success({ boardId: board.id, title: board.title, revision: board.revision, hint: view.hint(), you: { participantId, name: profile.name }, limits });
  }

  if (call['tool'] === 'board_outline') return reply(boardOutline(view, call['arguments']));
  if (call['tool'] === 'read_objects') return reply(await readObjects(view, call['arguments']));
  if (call['tool'] === 'search_board') return reply(await searchBoard(view, call['arguments']));
  if (call['tool'] === 'read_document') return reply(await readDocument(view, call['arguments']));
  if (call['tool'] === 'search_document') return reply(await searchDocument(view, call['arguments']));

  if (call['tool'] === 'read_guide') return readGuideTool(call['arguments']);
  if (call['tool'] === 'suggest_replies') return suggestReplies(call, board.revision, offer);
  if (call['tool'] === 'start_debate') return startDebateTool(call, startDebate);

  try {
    const result = await writeAgentTool(store, participantId, current => agentProfile(current, participantId, name),
      call['requestId'], call['tool'], call['arguments'], call['taskId']);
    if (result['outcome'] === 'conflicted') return failure(409, 'stale', 'The board has newer changes. Read it again before retrying.', result);
    return success(result);
  } catch (error) {
    if (error instanceof WriteError) return failure(error.status, error.code, error.message, error.details);
    if (!(error instanceof BoardError)) throw error;
    if (error.status === 409) {
      return failure(409, 'stale', error.message, { revision: store.read().revision, conflicts: error.id ? [{ id: error.id }] : [] });
    }
    return failure(422, 'invalid_change', error.message, error.id ? { id: error.id } : undefined);
  }
}

const success = (body: unknown): AgentReply => ({ status: 200, body });

const statuses: Record<ToolError['code'], number> = { invalid_arguments: 400, not_found: 404, file_not_found: 404, stale_cursor: 409, too_large: 413, search_timeout: 422 };
const reply = <T>(result: ViewResult<T>): AgentReply => {
  if (typeof result === 'object' && result !== null && 'error' in result) {
    const { code, message, details } = result.error;
    return failure(statuses[code], code, message, details);
  }
  return success(result);
};

async function readGuideTool(args: unknown): Promise<AgentReply> {
  const problem = readGuideProblem(args);
  if (problem) return failure(400, 'invalid_arguments', problem.say!, { path: problem.path });
  const { name } = args as { name?: string };
  const guides = await listGuides();
  if (name === undefined) return success({ guides });
  const guide = await readGuide(name);
  if (!guide) return failure(404, 'not_found', `There is no guide named "${name}".`, { guides: guides.map(item => item.name) });
  return success({ name: guide.name, description: guide.description, content: guide.content });
}
