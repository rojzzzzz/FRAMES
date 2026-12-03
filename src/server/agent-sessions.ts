import { createHash } from 'node:crypto';
import { MAX_MESSAGE_LENGTH, nameProblem } from '../domain/board.ts';
import { agentTaskCallPrefix, agentTaskResultPrefix, type AgentTaskProgress } from '../domain/agent-task.ts';
import { agentId, agentProfile, callAgentTool, type AgentReply } from './agent.ts';
import { idPattern, record } from './agent-write.ts';
import type { ProjectStore } from './store.ts';

export type AgentOutcome =
  | { status: 'completed' | 'interrupted'; explanation: string }
  | { status: 'failed'; code: string; explanation: string };

type TaskContext = {
  requestId: string;
  taskId: string;
  call(tool: string, args: Record<string, unknown>): Promise<AgentReply>;
};

export interface AgentSession {
  run(payload: unknown, context: TaskContext): Promise<AgentOutcome>;
}

export interface AgentAdapter {
  open(binding: { boardId: string; agentId: string }): Promise<AgentSession>;
}

type Dispatch = {
  progress: AgentTaskProgress;
  discussionId: string;
  objectId: string;
  fingerprint: string;
};

const fault = (status: number, code: string, message: string): AgentReply => ({ status, body: { error: { code, message } } });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fingerprint = (payload: unknown) => hash(JSON.stringify(payload, (_, value: unknown) =>
  record(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
const runtimeFailure: AgentOutcome = { status: 'failed', code: 'runtime_error', explanation: 'The agent runtime failed.' };

/** One host owns one board. Each binding has one adapter session and its own serial queue. */
export class AgentSessions {
  private readonly requests = new Map<string, Dispatch>();
  private readonly sessions = new Map<string, { session?: Promise<AgentSession>; tail: Promise<void> }>();

  constructor(private readonly store: ProjectStore, private readonly adapter: AgentAdapter) {}

  async idle(): Promise<void> {
    await Promise.all([...this.sessions.values()].map(queue => queue.tail));
  }

  progress(objectId: string): AgentTaskProgress[] {
    return [...this.requests.values()].filter(task => task.objectId === objectId).map(task => task.progress);
  }

  dispatch(name: string, input: unknown): AgentReply {
    if (!record(input) || typeof input.requestId !== 'string' || !idPattern.test(input.requestId)
      || typeof input.discussionId !== 'string' || !idPattern.test(input.discussionId) || !Object.hasOwn(input, 'payload')) {
      return fault(400, 'invalid_arguments', 'Send a discussionId, requestId and payload.');
    }
    const board = this.store.read(), { id: boardId } = board;
    const { requestId, payload } = input, participantId = agentId(boardId, name);
    const problem = nameProblem(board, participantId, name);
    if (!board.participants[participantId] && problem && problem !== 'Someone on this board already has that name.') {
      return fault(400, 'invalid_arguments', problem);
    }
    const discussion = board.discussions.find(item => item.id === input.discussionId);
    const origin = discussion?.messages.find(message => message.id === requestId);
    if (!discussion || !origin || board.participants[origin.authorId]?.kind !== 'human') {
      return fault(404, 'request_missing', 'Use a saved request from this board’s discussion.');
    }
    const signature = fingerprint([discussion.id, participantId, payload]);
    const previous = this.requests.get(requestId);
    if (previous) {
      if (previous.fingerprint !== signature) return fault(409, 'request_conflict', 'This request already has an agent task.');
      return { status: 200, body: previous.progress };
    }
    // A saved result is also a receipt. A restarted host must never rerun that request.
    if (board.history.some(entry => entry.taskId === requestId && entry.id === this.resultId(requestId))) {
      return fault(409, 'request_finished', 'This request already has a saved result.');
    }
    if (board.history.some(entry => entry.taskId === requestId && entry.id.startsWith(agentTaskCallPrefix))) {
      return fault(409, 'request_incomplete', 'This request already changed the board without saving a result.');
    }
    const progress: AgentTaskProgress = {
      requestId, taskId: requestId, agentId: participantId, agentName: agentProfile(board, participantId, name).name, status: 'queued',
    };
    const task = { progress, discussionId: discussion.id, objectId: discussion.origin.objectId, fingerprint: signature };
    this.requests.set(requestId, task);
    const queue = this.sessions.get(participantId) ?? { tail: Promise.resolve() };
    this.sessions.set(participantId, queue);
    queue.tail = queue.tail.then(() => {
      const session = queue.session ??= Promise.resolve().then(() => this.adapter.open({ boardId, agentId: participantId }));
      // Forget a failed open so the next task tries again.
      session.catch(() => { if (queue.session === session) queue.session = undefined; });
      return this.run(task, name, payload, session);
    });
    return { status: 202, body: progress };
  }

  private resultId(requestId: string) { return `${agentTaskResultPrefix}${hash(requestId)}`; }

  private async run(task: Dispatch, name: string, payload: unknown, session: Promise<AgentSession>) {
    const { progress, discussionId } = task;
    progress.status = 'active';
    let outcome: AgentOutcome;
    let step = 0;
    let running = true;
    try {
      outcome = await (await session).run(payload, {
        requestId: progress.requestId, taskId: progress.taskId,
        call: (tool, args) => {
          if (!running) return Promise.resolve(fault(409, 'task_finished', 'This agent task has ended.'));
          return callAgentTool(this.store, name, {
            requestId: `${agentTaskCallPrefix}${hash(`${progress.taskId}:${++step}`)}`, taskId: progress.taskId, tool, arguments: args,
          });
        },
      });
    } catch {
      outcome = runtimeFailure;
    } finally {
      running = false;
    }
    const resultId = this.resultId(progress.requestId);
    try {
      await this.store.changeAgent(progress.agentId, async board => ({
        result: undefined,
        profile: agentProfile(board, progress.agentId, name),
        request: {
          id: resultId, taskId: progress.taskId,
          commands: [{ type: 'reply', discussionId, message: {
            id: resultId, text: outcome.explanation.slice(0, MAX_MESSAGE_LENGTH), mentions: [],
          } }],
        },
      }));
    } catch {
      outcome = { status: 'failed', code: 'result_save_failed', explanation: 'FRAMES could not save the agent result.' };
    }
    progress.status = outcome.status;
    if (outcome.status === 'failed') progress.error = { code: outcome.code, message: outcome.explanation };
  }
}
