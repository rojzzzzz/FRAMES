import type { Board, Discussion, HistoryEntry, Message } from './board.ts';

export type AgentTaskStatus = 'queued' | 'active' | 'completed' | 'interrupted' | 'failed';

/** The board-facing identity and progress of a dispatch. */
export type AgentTaskProgress = {
  taskId: string;
  requestId: string;
  agentId: string;
  agentName: string;
  status: AgentTaskStatus;
  error?: { code: string; message: string };
};

/** What the board holds about one agent task: a request someone made in a discussion, and what agents saved for it. */
export type AgentTask = {
  /** The message that asked; its ID is also the task ID. */
  request: Message;
  discussion: Discussion;
  /** The agent's saved answer. Once there is one, the request never runs again. */
  result?: Message;
  /** Board changes saved for the request, oldest first, not counting the answer. Writes without an answer mean the task stopped part way. */
  writes: HistoryEntry[];
  /** Objects the task added to the board. */
  created: string[];
  /** The agent that left a change for collaborators to decide. */
  proposer?: string;
};

/**
 * Every agent task on the board, by request ID. A request appears once an agent saved anything for it.
 * Agent changes that name no saved request are not tasks.
 */
export function agentTasks(board: Board): ReadonlyMap<string, AgentTask> {
  const tasks = new Map<string, AgentTask>();
  if (!board.discussions.length) return tasks;
  const messages = new Map(board.discussions.flatMap(discussion => discussion.messages.map(message => [message.id, { message, discussion }] as const)));
  for (const entry of board.history) {
    if (!entry.taskId) continue;
    const asked = messages.get(entry.taskId);
    if (!asked) continue;
    let task = tasks.get(entry.taskId);
    if (!task) tasks.set(entry.taskId, task = { request: asked.message, discussion: asked.discussion, writes: [], created: [] });
    // The answer is the change that saved a message under its own ID. Only FRAMES saves one; an agent's board tools cannot post messages.
    const answer = entry.effects.some(effect => effect.target === 'message' && effect.messageId === entry.id) && messages.get(entry.id);
    if (answer) { task.result = answer.message; continue; }
    task.writes.push(entry);
    for (const effect of entry.effects) {
      if (effect.target === 'object' && effect.objectId && !effect.before.exists && effect.after.exists) task.created.push(effect.objectId);
    }
    if (!task.proposer && (entry.conflicts?.length || entry.effects.some(effect => effect.target === 'field' && effect.reviewText))) task.proposer = entry.actorId;
  }
  return tasks;
}
