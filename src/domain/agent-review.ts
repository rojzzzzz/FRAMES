import { agentTasks } from './agent-task.ts';
import { isId as id, isRecord as record } from './validation.ts';
import { BoardError, canonicalJson, clone, CONNECTION_FIELDS, OBJECT_FIELDS, valueAt, versionOf,
  type AgentConflict, type Board, type BoardObject, type ChangeRequest, type Command, type ConnectionField,
  type Effect, type Field, type HistoryEntry, type Resolution } from './board-model.ts';

/** The identity of an agent change and the field revision the collaborator compared. */
export type ReviewKey = Omit<Resolution, 'choice'>;
/** A held-back proposal or an applied text change, with its domain-owned decision key. */
export type AgentReview = ReviewKey & {
  sourceTaskId?: string | undefined;
  entryId: string;
  actorId: string;
  discussionId?: string | undefined;
  reason?: AgentConflict['reason'];
  applied?: { before: unknown; after: unknown };
  objectId?: string | undefined;
  current: unknown;
  proposed: unknown;
  applicable: boolean;
  decision?: { choice: Resolution['choice']; by: string; at: string };
  /** Where the object opens this review; absent when it has no visible destination. */
  link?: { objectId: string | null; requestId: string };
};

/** Stable identity of the originating change, independent of later field revisions. */
export const reviewKey = (review: Pick<ReviewKey, 'revision' | 'id' | 'field'>): string =>
  `${review.revision}:${review.id}:${review.field}`;

const revision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
/** Shared structural boundary for submitted and persisted review decisions. */
function isResolution(value: unknown): value is Resolution {
  return record(value) && id(value['taskId']) && revision(value['revision']) && id(value['id']) &&
    typeof value['field'] === 'string' && ['keep', 'apply', 'restore'].includes(value['choice'] as string) && revision(value['against']);
}
const keyFor = (entry: HistoryEntry, id: string, field: string, against: number): ReviewKey =>
  ({ taskId: entry.taskId ?? entry.id, revision: entry.revision, id, field, against });

/** All reviews, including saved decisions, oldest first. Arbitrary agent task IDs need no saved request. */
export function agentReviews(board: Board): AgentReview[] {
  const tasks = agentTasks(board);
  return board.history.flatMap(entry => {
    const discussion = entry.taskId ? tasks.get(entry.taskId)?.discussion : undefined;
    const common = { sourceTaskId: entry.taskId, entryId: entry.id, actorId: entry.actorId, discussionId: discussion?.id };
    const view = (key: ReviewKey, objectId?: string) => {
      const decided = decisionOn(board, key);
      return { ...common, ...key, objectId,
        ...(decided ? { decision: { choice: decided.resolution!.choice, by: decided.actorId, at: decided.timestamp } } : {}),
      };
    };
    return [
      ...(entry.conflicts ?? []).map(conflict => {
        const target = conflictTarget(board, conflict);
        const objectId = board.objects.some(o => o.id === conflict.id) ? conflict.id : undefined;
        return { ...view(keyFor(entry, conflict.id, conflict.field, target.version), objectId), reason: conflict.reason,
          current: target.exists ? target.value : null, proposed: conflict.proposed,
          applicable: canApplyConflict(board, conflict, target),
          ...(discussion && objectId ? { link: { objectId: discussion.origin.objectId, requestId: entry.taskId! } } : {}),
        };
      }),
      ...entry.effects.filter(effect => effect.target === 'field').filter(effect => effect.reviewText).map(effect => {
        const target = conflictTarget(board, { id: effect.objectId, field: 'text' });
        const objectId = target.incarnation === effect.incarnation ? effect.objectId : undefined;
        return { ...view(keyFor(entry, effect.objectId, 'text', target.version), objectId),
          current: target.value, proposed: effect.after.value,
          applied: { before: effect.before.value, after: effect.after.value },
          applicable: canRestoreText(board, entry, effect),
          ...(objectId ? { link: { objectId: discussion ? discussion.origin.objectId : objectId, requestId: discussion ? entry.taskId! : entry.id } } : {}),
        };
      }),
    ];
  });
}

/** Applied changes reviewed on the object itself, including saved decisions, oldest first. */
export function objectReviews(board: Board, objectId: string): AgentReview[] {
  return agentReviews(board).filter(review => review.applied && !review.discussionId && review.objectId === objectId);
}

/** Build exactly one decision against the compared field revision. Does not mutate the board or generate IDs. */
export function decide(board: Board, key: ReviewKey, choice: Resolution['choice'], requestId: string): ChangeRequest {
  const { taskId, revision: originRevision, id, field, against } = key;
  const decision: Resolution = { taskId, revision: originRevision, id, field, against, choice };
  const entry = board.history[originRevision - 1];
  const review = entry && reviewForDecision(entry, decision);
  if (!review) throw new BoardError('This agent change is not waiting for a decision.', 409);
  if (decisionOn(board, decision)) throw new BoardError('Someone already decided on this agent change.', 409);
  const target = conflictTarget(board, decision);
  if (target.version !== against) throw new BoardError('This field changed again. Compare and choose again.', 409);
  if (choice === 'restore' && (!review.effect || !canRestoreText(board, entry, review.effect))) {
    throw new BoardError('The text has newer changes and cannot be restored.', 409);
  }
  if (choice === 'apply' && (!review.conflict || !canApplyConflict(board, review.conflict, target))) {
    throw new BoardError('This proposal cannot be applied on its own. Related changes must be saved together.', 409);
  }
  const value = clone(review.effect ? review.effect.before.value : review.conflict?.proposed);
  const commands: Command[] = choice === 'keep' ? [] : target.command === 'set'
    ? [{ type: 'set', objectId: id, field: field as Field, value, expected: against, incarnation: target.incarnation! }]
    : [{ type: 'set-connection', connectionId: id, field: field as ConnectionField, value, expected: against, incarnation: target.incarnation! }];
  return { id: requestId, commands, resolve: decision };
}

/** Host enforcement uses the same decision builder as the browser. Command revisions are also checked by applyRequest. */
export function checkResolution(board: Board, request: ChangeRequest, actorId: string): void {
  const decision = request.resolve;
  // applyRequest validates the acting participant before checking a resolution.
  if (!isResolution(decision) || board.participants[actorId]!.kind !== 'human') throw new BoardError('Invalid decision on an agent change.');
  const expected = decide(board, decision, decision.choice, request.id).commands[0];
  const [command, ...rest] = request.commands;
  if (expected === undefined ? command !== undefined : rest.length || command?.type !== expected.type ||
    (command.type === 'set' ? command.objectId : command.type === 'set-connection' ? command.connectionId : undefined) !== decision.id ||
    (command.type === 'set' || command.type === 'set-connection' ? command.field : undefined) !== decision.field ||
    canonicalJson((command as { value: unknown }).value) !== canonicalJson((expected as { value: unknown }).value)) {
    throw new BoardError(decision.choice === 'restore' ? 'A decision restores only the previous text.' : 'A decision applies only the agent’s proposed value.');
  }
}

/** Validate a persisted decision's origin and uniqueness without rechecking later field changes. */
export function checkSavedResolution(board: Board, entry: HistoryEntry): void {
  if (entry.resolution === undefined) return;
  const decision = entry.resolution, origin = isResolution(decision) && decision.revision < entry.revision ? board.history[decision.revision - 1] : undefined;
  // parseBoard validates the history participant before checking its saved resolution.
  if (!origin || board.participants[entry.actorId]!.kind !== 'human' || !reviewForDecision(origin, decision) ||
    board.history.slice(0, entry.revision - 1).some(e => e.resolution && sameDecision(e.resolution, decision))) throw new BoardError('Invalid decision on an agent change.');
}

/** Applied agent text changes involving human work need a persisted before/after review. */
export function needsTextReview(board: Board, actorId: string, object: BoardObject, updated: BoardObject, field: Field): boolean {
  // applyRequest validates the acting participant before applying any field changes.
  return board.participants[actorId]!.kind === 'agent' && field === 'text' && object.content.text !== updated.content.text && (
    board.participants[object.provenance.createdBy]?.kind === 'human' ||
    board.participants[object.provenance.updatedBy]?.kind === 'human' ||
    // Saved history only names participants validated by parseBoard.
    board.history.some(change => board.participants[change.actorId]!.kind === 'human' && change.effects.some(effect =>
      effect.target === 'field' && effect.objectId === object.id && effect.incarnation === object.incarnation))
  );
}

/** Where a conflicting field stands now: whether its target exists, the revision it last changed at, and its value. */
function conflictTarget(board: Board, conflict: Pick<AgentConflict, 'id' | 'field'>): {
  exists: boolean; version: number; value: unknown; command?: 'set' | 'set-connection'; incarnation?: number;
} {
  if (conflict.id === board.id && conflict.field === 'order') return { exists: true, version: board.orderRevision, value: board.order };
  const object = board.objects.find(o => o.id === conflict.id);
  if (object && conflict.field === 'object') return { exists: true, version: object.revision, value: object };
  if (object && (OBJECT_FIELDS as readonly string[]).includes(conflict.field)) {
    const field = conflict.field as Field;
    return { exists: true, version: versionOf(object, field), value: valueAt(object, field), command: 'set', incarnation: object.incarnation };
  }
  const connection = board.connections.find(c => c.id === conflict.id);
  if (connection && conflict.field === 'connector') return { exists: true, version: connection.revision, value: connection };
  if (connection && (CONNECTION_FIELDS as readonly string[]).includes(conflict.field)) {
    const field = conflict.field as ConnectionField;
    return { exists: true, version: connection.versions[field], value: connection[field], command: 'set-connection', incarnation: connection.incarnation };
  }
  return { exists: false, version: Object.hasOwn(board.tombstones, conflict.id) ? board.tombstones[conflict.id] ?? 0 : 0, value: null };
}
const sameDecision = (a: Resolution, b: Pick<Resolution, 'revision' | 'id' | 'field'>) => a.revision === b.revision && a.id === b.id && a.field === b.field;
/** Whether a held-back proposal can be applied by itself. Older attachment conflicts can refer to an unregistered file. */
function canApplyConflict(board: Board, conflict: AgentConflict, target = conflictTarget(board, conflict)): boolean {
  return !!target.command && conflict.reason === 'changed' && !conflict.requiresBatch &&
    (conflict.field !== 'assetId' || (typeof conflict.proposed === 'string' && Object.hasOwn(board.assets, conflict.proposed)));
}
function canRestoreText(board: Board, entry: HistoryEntry, effect: Extract<Effect, { target: 'field' }>): boolean {
  const target = conflictTarget(board, { id: effect.objectId, field: 'text' });
  return target.incarnation === effect.incarnation && target.version === entry.revision;
}
function reviewForDecision(entry: HistoryEntry, decision: Resolution) {
  if (entry.taskId === decision.taskId && decision.choice !== 'restore') {
    const conflict = entry.conflicts?.find(c => c.id === decision.id && c.field === decision.field);
    if (conflict) return { conflict };
  }
  if (keyFor(entry, decision.id, decision.field, decision.against).taskId === decision.taskId && decision.field === 'text' && decision.choice !== 'apply') {
    const effect = entry.effects.filter(e => e.target === 'field').find(e => e.reviewText && e.objectId === decision.id);
    if (effect) return { effect };
  }
}
/** The saved decision on one conflict of the agent entry at `revision`, if a collaborator made one. */
const decisionOn = (board: Pick<Board, 'history'>, conflict: Pick<Resolution, 'revision' | 'id' | 'field'>) =>
  board.history.find(entry => entry.resolution && sameDecision(entry.resolution, conflict));
