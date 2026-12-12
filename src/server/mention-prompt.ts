import { isRecord as record } from '../domain/validation.ts';
import type { Guide } from './guides.ts';
import { contextJson, type MentionPayload } from './mention-context.ts';

/** How an agent process starts `frames mcp` for this project. The adapter adds `--name` for its agent. */
export type FramesMcpCommand = { command: string; args: string[] };

/** A mention task can run for a while: research, diagrams and documents take several tool calls. */
export const MENTION_TIMEOUT_MS = 10 * 60_000;

export const framesMcpForAgent = (tools: FramesMcpCommand, name: string): FramesMcpCommand => ({ command: tools.command, args: [...tools.args, '--name', name] });

export function isMentionPayload(payload: unknown): payload is MentionPayload {
  return record(payload) && record(payload['request']) && typeof payload['request']['taskId'] === 'string' && typeof payload['request']['text'] === 'string';
}

/** Codex generates pictures with its own image generation; every other agent draws diagrams and charts as code and leaves photos and illustrations to Codex. The workflow is the `images` guide. */
const imageInstruction = (agent: string) => agent === 'Codex'
  ? 'You can generate images; attach them by file path, never as text.'
  : 'You can draw diagrams and charts yourself, as SVG written into the document or as a rendered image (see the images guide); for a photo or an illustration, ask them to mention @Codex.';

const contextInstruction = 'The request is request.text; request.replyTo is the message being answered. Context includes the origin, selection, attachments, priorObjects created earlier in this discussion (newest first), and a board hint. Read omitted entries by ID when needed.';
const readInstruction = 'Read the board with board_outline, search_board and read_objects; follow `next` only as far as you need. view_object shows image/document pixels with a board coordinate mapping.';
const behaviorInstruction = 'Answer questions in the discussion when no board edit is requested. Use only the board tools when board content is enough to complete the request. For work that requires project files, use your native tools and consult applicable project guidance. Change project files only when the request explicitly asks for it. Respect tool denials and do not work around them.';
const replyInstruction = 'Your final reply is posted under the request. Answer directly in the requester’s language and briefly confirm any board changes. Leave out internal workflow, setup and tool narration. Report a tool limitation only if it prevented part of the requested work.';

const writeInstruction = (taskId: string, revision: number | string) => `Board writes need taskId ${taskId} on every call and basedOn set to the revision you last read (${revision} in this context). attach_asset adds documents/images; edit_document edits existing documents/HTML, never project files.`;
const boardPlacementInstruction = 'Place requested new objects in a suitable spot using the board layout.';
const objectLinkInstruction = 'Link every board object you name in your reply as [label](frames:OBJECT_ID), using its actual ID, e.g. [Launch plan](frames:object-plan). Never invent IDs.';
const originEditInstruction = 'For an origin with editable board text, use update_objects with origin.id to rewrite, correct, shorten or summarize the origin in place. This is the default for a request like "summarize this". FRAMES shows the edit for review. Only create a separate object when requested or when the requested output needs a distinct object, such as a new diagram. Place those new objects near the origin.';

/** Experimental placement of standing mention rules. Product adapters default to message. */
export type MentionRulesMode = 'message' | 'system';

/** Identical across agents, boards and mentions: no request data, capabilities or guide catalog. */
export const standingMentionRules = [
  contextInstruction, readInstruction,
  writeInstruction('set to request.taskId', 'board.revision'),
  `If origin is null: ${boardPlacementInstruction} Otherwise: ${originEditInstruction}`,
  behaviorInstruction, replyInstruction, objectLinkInstruction,
].join('\n');

/** The instruction an agent receives for a mention: what was asked, how to use the board, and the minimal context (ADR 0003). */
export function mentionPrompt(payload: MentionPayload, guides: Guide[] = [], rules: MentionRulesMode = 'message'): string {
  const { request, board, origin } = payload;
  const introduction = [
    `${request.from} mentioned you as @${request.agent} in a discussion on the FRAMES board "${board.title}".`,
    origin === null ? 'This request comes from the board discussion. Use the whole board as context for it.'
      : 'The origin is the object the discussion started from.',
  ];
  const catalog = guides.length ? [['Guides, each a skill or opened with read_guide when the work calls for it:', ...guides.map(guide => `- ${guide.name}: ${guide.description}`)].join('\n')] : [];
  const context = ['', '<frames-context>', contextJson(payload), '</frames-context>'];
  if (rules === 'system') return [...introduction, imageInstruction(request.agent), ...catalog, ...context].join('\n');
  return [
    ...introduction,
    contextInstruction,
    readInstruction,
    writeInstruction(`"${request.taskId}"`, board.revision),
    imageInstruction(request.agent),
    ...catalog,
    origin === null ? boardPlacementInstruction : originEditInstruction,
    behaviorInstruction,
    replyInstruction,
    objectLinkInstruction,
    ...context,
  ].join('\n');
}
