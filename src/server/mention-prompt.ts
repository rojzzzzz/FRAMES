import { isRecord as record } from '../domain/validation.ts';
import type { Guide } from './guides.ts';
import { contextJson, type MentionPayload } from './mention-context.ts';

/** How an agent process starts `frames mcp` for this project. The adapter adds `--name` for its agent. */
export type FramesMcpCommand = { command: string; args: string[] };

/** A mention task can run for a while: research, diagrams and documents take several tool calls. */
export const MENTION_TIMEOUT_MS = 10 * 60_000;

export const framesMcpForAgent = (tools: FramesMcpCommand, name: string): FramesMcpCommand => ({ command: tools.command, args: [...tools.args, '--name', name] });

export function isMentionPayload(payload: unknown): payload is MentionPayload {
  return record(payload) && record(payload.request) && typeof payload.request.taskId === 'string' && typeof payload.request.text === 'string';
}

/** Only Codex can create pictures (with its own image generation); every other agent places pictures that already exist. */
const imageInstruction = (agent: string) => agent === 'Codex'
  ? 'To add a new picture, generate the image with your image generation tool, then call attach_asset with the path of the file it saved: without objectId it becomes an image card; with objectId of the document and as set to the name the document will use (such as "hero.png"), the image joins that document. Then use edit_document to write the reference into the source (an img tag with src "hero.png" in HTML, or ![alt](hero.png) in Markdown). Never put image bytes or base64 in text.'
  : 'You cannot generate images. To place a picture that already exists (a project file), call attach_asset with its path: without objectId it becomes an image card; with objectId of the document and as set to the name the document will use (such as "hero.png"), the image joins that document, and edit_document then writes the reference into the source (an img tag with src "hero.png" in HTML, or ![alt](hero.png) in Markdown). When a request needs a new picture, say so and ask them to mention @Codex, which can generate images. Never put image bytes or base64 in text.';

/** The instruction an agent receives for a mention: what was asked, how to use the board, and the minimal context (ADR 0003). */
export function mentionPrompt(payload: MentionPayload, guides: Guide[] = []): string {
  const { request, board, origin } = payload;
  return [
    `${request.from} mentioned you as @${request.agent} in a discussion on the FRAMES board "${board.title}".`,
    origin === null ? 'This request comes from the board discussion. Use the whole board as context for it.'
      : 'The origin is the object the discussion started from.',
    'Their request is in request.text in the context below. If request.replyTo is present, it contains the specific earlier message they are answering. The context includes the origin when present, selected objects (selection), attached board files (attachments) and a one-line board hint. Omitted entries were left out to keep it small: read them by ID if you need them.',
    'Use the FRAMES board tools for anything else on the board: board_outline lists objects and sections, search_board finds text, read_objects returns full content by ID. Results are paged; follow `next` only as far as you need.',
    `To put work on the board, use the FRAMES write tools (create_diagram, add_objects, update_objects, attach_asset) with taskId "${request.taskId}" on every call and basedOn set to the revision you last read (${board.revision} in this context). Use attach_asset to add a new Markdown or HTML document or an image. To change an existing document or HTML app, use edit_document, not project files.`,
    imageInstruction(request.agent),
    ...guides.length ? [['Guides, each a skill or opened with read_guide when the work calls for it:', ...guides.map(guide => `- ${guide.name}: ${guide.description}`)].join('\n')] : [],
    origin === null ? 'Place requested new objects in a suitable spot using the board layout.'
      : 'For an origin with editable board text, use update_objects with origin.id to rewrite, correct, shorten or summarize the origin in place. This is the default for a request like "summarize this". FRAMES shows the edit for review. Only create a separate object when requested or when the requested output needs a distinct object, such as a new diagram. Place those new objects near the origin.',
    'Answer questions in the discussion when no board edit is requested. Use only the board tools when board content is enough to complete the request. For work that requires project files, use your native tools and consult applicable project guidance. Change project files only when the request explicitly asks for it. Respect tool denials and do not work around them.',
    'Your final reply is posted under the request. Answer directly in the requester’s language and briefly confirm any board changes. Leave out internal workflow, setup and tool narration. Report a tool limitation only if it prevented part of the requested work.',
    '',
    '<frames-context>',
    contextJson(payload),
    '</frames-context>',
  ].join('\n');
}
