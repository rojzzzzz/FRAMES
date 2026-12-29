import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { idPattern, isRecord as record } from '../domain/validation.ts';
import type { TaskRecord } from '../domain/agent-task-recovery.ts';
import type { HostLog } from './host-log.ts';
import { writeFileAtomic } from './replace-file.ts';

const STATUSES = new Set(['queued', 'active', 'completed', 'interrupted', 'failed']);
const text = (value: unknown): value is string => typeof value === 'string';

/** A record is read back only when every field the host relies on is there; a damaged one is skipped, never guessed at. */
function parse(value: unknown): TaskRecord | undefined {
  if (!record(value) || value['version'] !== 1) return undefined;
  const { requestId, taskId, agentId, agentName, discussionId, objectId, fingerprint, requester, status, acceptedAt, startedAt, error } = value;
  if (!text(requestId) || !idPattern.test(requestId) || !text(taskId) || !text(agentId) || !text(agentName) || !text(discussionId)
    || (objectId !== null && !text(objectId)) || !text(fingerprint) || (requester !== 'host' && requester !== 'guest')
    || !text(status) || !STATUSES.has(status) || !text(acceptedAt) || (startedAt !== undefined && !text(startedAt))) return undefined;
  const failure = record(error) && text(error['code']) && text(error['message']) ? { code: error['code'], message: error['message'] } : undefined;
  return { version: 1, requestId, taskId, agentId, agentName, discussionId, objectId, fingerprint, requester, status: status as TaskRecord['status'], acceptedAt,
    ...(startedAt ? { startedAt } : {}), ...(failure ? { error: failure } : {}) };
}

/**
 * What the host knows of each agent task that has not ended with an answer on the board, one file per request under
 * `.frames/recovery/tasks`. It is the host's own memory of what it accepted: the board's history stays the account people read,
 * and the agent's own transcript stays with the agent. A record is removed once the task's answer is saved, so the folder holds
 * only tasks a restart could cut short, and never holds a request's text, its context or a secret.
 */
export class TaskJournal {
  private writes: Promise<void> = Promise.resolve();

  constructor(private readonly project: string, private readonly log?: HostLog) {}

  private get folder() { return join(this.project, '.frames', 'recovery', 'tasks'); }
  private file(requestId: string) { return join(this.folder, `${requestId}.json`); }

  /** Everything the previous host left, read at once: a starting host must know before it accepts its first request. */
  read(): TaskRecord[] {
    let names: string[];
    try { names = readdirSync(this.folder).filter(name => name.endsWith('.json')); } catch { return []; }
    const records: TaskRecord[] = [];
    for (const name of names) {
      try {
        const task = parse(JSON.parse(readFileSync(join(this.folder, name), 'utf8')));
        if (task && `${task.requestId}.json` === name) records.push(task);
        else this.log?.error('reading a task record', new SyntaxError(`${name} is not a task record.`));
      } catch (error) { this.log?.error('reading a task record', error); }
    }
    return records;
  }

  /** Saves the record after the writes already waiting, returning whether it reached disk. */
  save(task: TaskRecord): Promise<boolean> {
    return this.queue(async () => {
      await mkdir(this.folder, { recursive: true });
      await writeFileAtomic(this.file(task.requestId), JSON.stringify(task, null, 2) + '\n');
    }, 'saving a task record');
  }

  remove(requestId: string): Promise<boolean> {
    return this.queue(() => unlink(this.file(requestId)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }), 'removing a task record');
  }

  idle(): Promise<void> { return this.writes; }

  private queue(write: () => Promise<void>, doing: string): Promise<boolean> {
    const done = this.writes.then(write).then(() => true, (error: unknown) => {
      this.log?.error(doing, error);
      return false;
    });
    this.writes = done.then(() => {});
    return done;
  }
}
