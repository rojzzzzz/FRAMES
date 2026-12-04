import type { Board } from './board.ts';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Saved human messages addressed to the first connected agent they mention, in command order. */
export function* savedAgentMentions(board: Board, request: unknown, authorId: string, agentIds: ReadonlySet<string>) {
  if (!agentIds.size || !record(request) || !Array.isArray(request.commands) || board.participants[authorId]?.kind !== 'human') return;
  for (const command of request.commands) {
    if (!record(command)) continue;
    const started = command.type === 'discuss' && record(command.discussion) ? command.discussion : undefined;
    const discussionId = started?.objectId === null ? board.discussions.find(d => d.origin.objectId === null)?.id
      : started ? started.id : command.type === 'reply' ? command.discussionId : undefined;
    const sent = started ? started.message : command.type === 'reply' ? command.message : undefined;
    if (typeof discussionId !== 'string' || !record(sent)) continue;
    const message = board.discussions.find(item => item.id === discussionId)?.messages.find(item => item.id === sent.id);
    if (!message || message.authorId !== authorId) continue;
    const agentId = message.mentions.find(id => agentIds.has(id));
    if (agentId) yield { discussionId, messageId: message.id, agentId };
  }
}
