import type { Board, Discussion } from './board.ts';

export type AgentMention = { discussionId: string; messageId: string; agentId: string };

/**
 * The messages a person saved with request `requestId`, each addressed to the first of `agentIds` it mentions, in save order.
 * Read from the change's saved history entry, so each message is where the board placed it.
 */
export function* agentMentions(board: Board, requestId: string, agentIds: ReadonlySet<string>): Generator<AgentMention> {
  if (!agentIds.size) return;
  const entry = board.history.find(item => item.id === requestId);
  if (!entry || board.participants[entry.actorId]?.kind !== 'human') return;
  for (const effect of entry.effects) {
    if (!effect.discussionId || effect.before.exists || !effect.after.exists) continue;
    const messageId = effect.target === 'message' ? effect.messageId
      : effect.target === 'discussion' ? (effect.after.value as Discussion).messages[0]?.id : undefined;
    const message = board.discussions.find(item => item.id === effect.discussionId)?.messages.find(item => item.id === messageId);
    const agentId = message?.mentions.find(id => agentIds.has(id));
    if (message && agentId) yield { discussionId: effect.discussionId, messageId: message.id, agentId };
  }
}
