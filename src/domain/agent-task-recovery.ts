import type { AgentTask, AgentTaskProgress, AgentTaskStatus } from './agent-task.ts';

/** What a host that stopped knew of one agent task: enough to say what became of it, never the request itself. */
export type TaskRecord = {
  version: 1;
  requestId: string;
  taskId: string;
  agentId: string;
  agentName: string;
  discussionId: string;
  objectId: string | null;
  /** Identifies the request's content, so the same request sent again is recognised and a different one with the same ID is not. */
  fingerprint: string;
  requester: 'host' | 'guest';
  status: AgentTaskStatus;
  acceptedAt: string;
  startedAt?: string;
  error?: { code: string; message: string };
};

/**
 * What a restarted host may say about a task it never saw finish. The board decides first: an answer saved for the request means it
 * completed, whatever the record says. Otherwise a task that was still queued ran nothing, and one that was working is interrupted:
 * the board keeps what it saved, and nothing it did elsewhere is known, so the message never calls it finished or safe to repeat.
 * `undefined` means the task needs no progress entry: the board shows its answer.
 */
export function recoveredProgress(record: TaskRecord, saved: AgentTask | undefined): AgentTaskProgress | undefined {
  if (saved?.result || record.status === 'completed') return undefined;
  const { requestId, taskId, agentId, agentName } = record;
  const base = { requestId, taskId, agentId, agentName };
  if (record.status === 'interrupted' || record.status === 'failed') {
    return { ...base, status: record.status, ...(record.error ? { error: record.error } : {}) };
  }
  if (record.error) return { ...base, status: 'interrupted', error: record.error };
  const kept = saved?.writes.length ?? 0;
  if (record.status === 'queued' && kept === 0) {
    return { ...base, status: 'interrupted', error: { code: 'restart_before_start',
      message: `FRAMES stopped before ${agentName} started this request. Nothing ran for it. Mention ${agentName} again to ask.` } };
  }
  const changes = kept === 0 ? 'No changes were saved for it. Anything it did in the project folder was not tracked'
    : `${kept === 1 ? '1 change it saved stays' : `${kept} changes it saved stay`} on the board. Anything else it did in the project folder was not tracked`;
  return { ...base, status: 'interrupted', error: { code: 'restart_interrupted',
    message: `FRAMES stopped while ${agentName} was working on this request. ${changes}, so check the project before you ask again.` } };
}
