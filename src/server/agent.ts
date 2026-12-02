import { createHash } from 'node:crypto';
import { BoardError, nameProblem, type Command } from '../domain/board.ts';
import type { ProjectStore } from './store.ts';

/** A tool result or an error, as the agent endpoint sends it. See docs/agent-tools.md. */
export type AgentReply = { status: number; body: unknown };
const failure = (status: number, code: string, message: string, details?: Record<string, unknown>): AgentReply =>
  ({ status, body: { error: { code, message, ...(details ? { details } : {}) } } });
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const requestId = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const APPLY_COMMANDS = ['create', 'set', 'delete', 'order', 'connect', 'set-connection', 'disconnect'];

/** Tool definitions for `GET /api/agent/tools`, in the shape MCP lists them. */
export const AGENT_TOOLS = [{
  name: 'apply_changes',
  description: 'Apply board commands (create, set, delete, order, connect, set-connection, disconnect) as one all-or-nothing change. Commands carry the expected revisions read from the board.',
  inputSchema: {
    type: 'object',
    properties: {
      basedOn: { type: 'integer', minimum: 0, description: 'The board revision you last read.' },
      commands: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'object', properties: { type: { enum: APPLY_COMMANDS } }, required: ['type'] } },
      taskId: { type: 'string', description: 'Groups the changes made for one piece of work.' },
    },
    required: ['basedOn', 'commands'],
  },
}];

/** The participant an agent name always maps to on this board, ignoring letter case. */
const agentId = (boardId: string, name: string) => `agent-${createHash('sha256').update(`${boardId}\n${name.normalize('NFC').toLocaleLowerCase()}`).digest('hex').slice(0, 32)}`;

/** Runs one tool call from the agent named `name`. */
export async function callAgentTool(store: ProjectStore, name: string, call: unknown): Promise<AgentReply> {
  const board = store.read();
  const participantId = agentId(board.id, name);
  const known = board.participants[participantId];
  const problem = known ? undefined : nameProblem(board, participantId, name);
  if (problem && problem !== 'Someone on this board already has that name.') return failure(400, 'invalid_arguments', `X-Frames-Agent: ${problem}`, { path: 'X-Frames-Agent' });
  // A person already uses this name, so the agent joins under a marked one.
  const profile = { name: known?.name ?? (problem ? `${name.slice(0, 32)} (agent)` : name), kind: 'agent' as const };

  if (!record(call) || typeof call.requestId !== 'string' || !requestId.test(call.requestId)) return failure(400, 'invalid_arguments', 'Send a requestId of letters, digits, and _ . : - (up to 128).', { path: 'requestId' });
  const earlier = board.history.find(entry => entry.id === call.requestId);
  if (earlier && earlier.actorId !== participantId) return failure(409, 'request_conflict', 'This requestId was already used for another change. Send a new one.');
  if (call.tool !== 'apply_changes') return failure(404, 'unknown_tool', `There is no tool called ${JSON.stringify(call.tool)}.`);
  const args = call.arguments;
  if (!record(args) || !Number.isSafeInteger(args.basedOn) || (args.basedOn as number) < 0) return failure(400, 'invalid_arguments', 'basedOn is the board revision you last read.', { path: 'basedOn' });
  if (!Array.isArray(args.commands) || args.commands.length === 0 || args.commands.length > 500) return failure(400, 'invalid_arguments', 'Send 1 to 500 commands.', { path: 'commands' });
  // MCP clients pass taskId with the tool's arguments; HTTP clients may send it with the call.
  const taskId = call.taskId ?? args.taskId;
  if (taskId !== undefined && (typeof taskId !== 'string' || !requestId.test(taskId))) return failure(400, 'invalid_arguments', 'taskId uses the same characters as requestId.', { path: 'taskId' });
  const index = args.commands.findIndex(command => !record(command) || !APPLY_COMMANDS.includes(command.type as string));
  if (index >= 0) return failure(400, 'invalid_arguments', `apply_changes accepts ${APPLY_COMMANDS.join(', ')}.`, { path: `commands/${index}/type` });

  try {
    const saved = await store.change({ id: call.requestId, commands: args.commands as Command[], ...(taskId ? { taskId } : {}) }, participantId, profile);
    return { status: 200, body: { revision: saved.history.find(entry => entry.id === call.requestId)?.revision ?? saved.revision } };
  } catch (error) {
    if (!(error instanceof BoardError)) throw error;
    if (error.status === 409) return failure(409, 'stale', error.message);
    return failure(422, 'invalid_change', error.message);
  }
}
