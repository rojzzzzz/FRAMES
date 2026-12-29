import { createHash } from 'node:crypto';
import type { Board } from '../domain/board.ts';
import { tally, type Side } from '../domain/debate.ts';
import { isId, isRecord } from '../domain/validation.ts';
import { sectionIdOf } from './debate-board.ts';

/** The same name on disk and in an archive, scoped to the board that owns the debate. */
export const debateRecordName = (boardId: string, debateId: string) =>
  createHash('sha256').update(`${boardId}\n${debateId}`).digest('hex').slice(0, 32) + '.json';

export function readDebateRecord(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch { return undefined; }
}

const side = (value: unknown): value is Side => value === 0 || value === 1;
const tone = (value: unknown) => value === undefined || value === 'joke' || value === 'serious';
const text = (value: unknown) => typeof value === 'string';
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const pair = (value: unknown, item: (value: unknown) => boolean) =>
  Array.isArray(value) && value.length === 2 && value.every(item);

function validPost(post: unknown): boolean {
  return isRecord(post) && isId(post['id']) && text(post['ref']) && count(post['turn']) &&
    text(post['text']) && side(post['side']) && side(post['column']) &&
    ['argument', 'reply', 'evidence', 'plan', 'drawing', 'sticker'].some(kind => kind === post['kind']) &&
    (post['to'] === undefined || text(post['to'])) && (post['fair'] === undefined || side(post['fair'])) &&
    (post['sources'] === undefined || (Array.isArray(post['sources']) &&
      post['sources'].every(source => isRecord(source) && isId(source['objectId']) && text(source['label']))));
}

/** Archived debates can show a vote or its result, but can never start an agent turn on import. */
export function validArchivedDebate(record: Record<string, unknown> | undefined, board: Board, name: string): boolean {
  if (!record) return false;
  const { version, id, sectionId, status, closed, result, agents, askerId, discussionId, question, title, labels, startedAt, turns, posts, votes, layout } = record;
  const participant = (value: unknown) => isId(value) && Object.hasOwn(board.participants, value);
  if (version !== 1 || !isId(id) || name !== debateRecordName(board.id, id) || sectionId !== sectionIdOf(id) ||
    !participant(askerId) || !isId(discussionId) || !pair(agents, participant) || !text(question) || !text(title) || !text(startedAt) ||
    (labels !== undefined && !pair(labels, text)) || !tone(record['tone']) || !tone(record['asked']) ||
    (record['halted'] !== undefined && !text(record['halted'])) || !isRecord(layout) ||
    !Array.isArray(posts) || !posts.every(validPost) ||
    !Array.isArray(turns) || !turns.every(turn => isRecord(turn) && count(turn['n']) && side(turn['side']) &&
      text(turn['startedAt']) && ['running', 'done', 'failed'].some(state => state === turn['status'])) ||
    !isRecord(votes) || !Object.entries(votes).every(([id, value]) => participant(id) && side(value))) return false;

  if (status === 'voting') return closed === undefined && result === undefined;
  if (status !== 'closed') return false;
  if (closed === 'stopped') return result === undefined;
  if (closed !== 'ended' || !isRecord(result) || !Array.isArray(result['counts'])) return false;
  const [first, second] = tally({ votes: votes as Record<string, Side> });
  return result['counts'].length === 2 && result['counts'][0] === first && result['counts'][1] === second &&
    result['winner'] === (first === second ? null : first > second ? 0 : 1);
}
