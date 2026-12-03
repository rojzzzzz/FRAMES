export type AgentTaskStatus = 'queued' | 'active' | 'completed' | 'interrupted' | 'failed';
export const agentTaskCallPrefix = 'agent-call-';
export const agentTaskResultPrefix = 'agent-result-';

/** The board-facing identity and progress of a dispatch. */
export type AgentTaskProgress = {
  taskId: string;
  requestId: string;
  agentId: string;
  agentName: string;
  status: AgentTaskStatus;
  error?: { code: string; message: string };
};
