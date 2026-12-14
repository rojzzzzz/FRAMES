import { MAX_SUGGESTION_LENGTH, MAX_SUGGESTIONS, SUGGESTIONS_RULE, validSuggestions } from '../domain/board.ts';
import { array, id, object, string, type Schema } from './agent-schema.ts';
import { invalid } from './agent-write-common.ts';

/** The tool that lets an agent offer quick replies. It changes no board data: FRAMES saves the options with the agent's answer. */
export const replyTools: Record<'suggest_replies', { description: string; inputSchema: Schema }> = {
  suggest_replies: {
    description: `Offer up to ${MAX_SUGGESTIONS} quick replies as buttons under your answer, for when you ask the requester a question with a few clear answers. Send the mention's taskId. A person's click replies with that option and mentions you. Calling it again replaces the earlier options.`,
    inputSchema: object({
      taskId: id,
      options: array(string(MAX_SUGGESTION_LENGTH, { codePoints: true }), 1, MAX_SUGGESTIONS),
    }, ['options']),
  },
};

/** The trimmed options in a checked `suggest_replies` call. */
export function suggestedOptions(args: unknown): string[] {
  const options = (args as { options: string[] }).options.map(option => option.trim());
  if (!validSuggestions(options)) invalid('arguments/options', SUGGESTIONS_RULE);
  return options;
}
