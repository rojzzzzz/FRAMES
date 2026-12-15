import type { Board, CreatedMessage, Message } from './board.ts';
import { agentTasks } from './agent-task.ts';
export type AgentMention = { discussionId: string; messageId: string; agentId: string };

/** Agent-to-agent hops a chain that a person started may take: person to A is hop 0, A to B is 1, B to C is 2. */
export const MAX_AGENT_HOPS = 2;

/**
 * Newly saved messages addressed to the first connected agent they mention, in save order.
 * An agent never addresses itself, so its message goes to the first other agent it mentions.
 */
export function* agentMentions(board: Board, messages: readonly CreatedMessage[], agentIds: ReadonlySet<string>): Generator<AgentMention> {
  for (const { discussionId, message } of messages) {
    if (!board.participants[message.authorId]) continue;
    const agentId = message.mentions.find(id => agentIds.has(id) && id !== message.authorId);
    if (agentId) yield { discussionId, messageId: message.id, agentId };
  }
}

/**
 * How far agents have carried a request along, read from what the board saved: each agent's answer is saved for
 * the request it answered, so the chain behind any message survives a restart and a reload.
 */
export function agentChain(board: Board) {
  const requestOf = new Map<string, Message>();
  for (const task of agentTasks(board).values()) if (task.result) requestOf.set(task.result.id, task.request);
  /** Agent answers between a person's message and this one; a person's own message is 0. */
  const hops = (message: Message): number => {
    let count = 0;
    for (let at: Message | undefined = message; at && board.participants[at.authorId]?.kind === 'agent' && count <= MAX_AGENT_HOPS + 1; at = requestOf.get(at.id)) count++;
    return count;
  };
  /** The person whose message started the chain this message is part of, or undefined when no person's message can be found within the hop limit. */
  const starter = (message: Message): string | undefined => {
    let at: Message | undefined = message;
    for (let count = 0; at && count <= MAX_AGENT_HOPS + 1; count++) {
      if (board.participants[at.authorId]?.kind !== 'agent') return at.authorId;
      at = requestOf.get(at.id);
    }
    return undefined;
  };
  return {
    hops,
    starter,
    /** Whether an agent's message names another agent but sits too deep in a chain to start its task. */
    stopped: (message: Message) => hops(message) > MAX_AGENT_HOPS
      && message.mentions.some(id => id !== message.authorId && board.participants[id]?.kind === 'agent'),
  };
}
