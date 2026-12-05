import type { Board, CreatedMessage } from './board.ts';
export type AgentMention = { discussionId: string; messageId: string; agentId: string };
/** Newly saved human messages addressed to the first connected agent they mention, in save order. */
export function* agentMentions(board: Board, messages: readonly CreatedMessage[], agentIds: ReadonlySet<string>): Generator<AgentMention> {
  if (!agentIds.size) return;
  for (const { discussionId, message } of messages) {
    if (board.participants[message.authorId]?.kind !== 'human') continue;
    const agentId = message.mentions.find(id => agentIds.has(id));
    if (agentId) yield { discussionId, messageId: message.id, agentId };
  }
}
