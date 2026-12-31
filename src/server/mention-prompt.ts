import { isRecord as record } from '../domain/validation.ts';
import type { Guide } from './guides.ts';
import { contextJson, type MentionPayload } from './mention-context.ts';
import type { ConnectorUse } from '../domain/connectors.ts';
import type { AgentPeer } from './agent-sessions.ts';
import { MAX_AGENT_HOPS } from '../domain/agent-mentions.ts';

/** How an agent process starts `frames mcp` for this project. The adapter adds `--name` for its agent. */
export type FramesMcpCommand = { command: string; args: string[] };

/** A mention task can run for a while: research, diagrams and documents take several tool calls. */
export const MENTION_TIMEOUT_MS = 10 * 60_000;

export const framesMcpForAgent = (tools: FramesMcpCommand, name: string): FramesMcpCommand => ({ command: tools.command, args: [...tools.args, '--name', name] });

export function isMentionPayload(payload: unknown): payload is MentionPayload {
  return record(payload) && record(payload['request']) && typeof payload['request']['taskId'] === 'string' && typeof payload['request']['text'] === 'string';
}

function imageInstruction(imageGeneration: boolean, peers: readonly AgentPeer[], handoffs: number): string {
  if (imageGeneration) return 'You can generate images; attach them by file path, never as text.';
  const charts = 'Draw a chart, or a diagram inside a document, as SVG or a rendered image (see the images guide).';
  const imageAgents = peers.filter(peer => peer.imageGeneration).map(peer => `@${peer.name}`).join(' or ');
  if (!imageAgents) return `${charts} No enabled agent can generate photos or illustrations.`;
  if (handoffs >= MAX_AGENT_HOPS) return `${charts} The handoff limit has been reached. For a photo or an illustration, tell the person to ask ${imageAgents}.`;
  return `${charts} For a photo or an illustration, hand off by mentioning ${imageAgents} in your reply.`;
}

const contextInstruction = 'request.text is the request; request.replyTo the answered message. Context: origin, selection, attachments, priorObjects created earlier in this discussion (newest first), board hint. Read omitted IDs as needed.';
const readInstruction = 'Read the board with board_outline, search_board and read_objects; follow `next` only as far as you need. view_object shows images, documents and diagrams with a board coordinate mapping.';
const behaviorInstruction = 'Otherwise answer questions in the discussion. Use only the board tools when board content is enough to complete the request. Read needed project files with native tools and project guidance; change them only on explicit request. Respect tool denials and do not work around them.';
const debateInstruction = 'To debate or argue a question with another agent, call start_debate; never argue it in the chat. Only a request counts, not a mention of a debate.';
const replyInstruction = 'Reply under the request. Answer directly in the requester’s language. Briefly confirm changes, except sticker verdicts. No workflow or tool narration. Report a tool limitation only if it prevented part of the requested work.';
const voiceInstruction = 'Be warm and playful; follow the voice guide. For a simple verdict on an object, read the voice guide, place a sticker and reply only with its linked emoji. Create images only when asked or clearly the best answer.';

const writeInstruction = (taskId: string, revision: number | string) => `Board writes need taskId ${taskId} on every call and basedOn set to the revision you last read (${revision} in this context). attach_asset adds documents/images; edit_document edits existing documents/HTML, never project files.`;
const boardPlacementInstruction = 'Place new objects using the board layout.';
const objectLinkInstruction = 'Link every board object you name in your reply as [label](frames:OBJECT_ID), using its actual ID, e.g. [Launch plan](frames:object-plan). Never invent IDs.';
const originEditInstruction = 'For an origin with editable board text, use update_objects with origin.id to rewrite, correct, shorten or summarize the origin in place. This is the default for a request like "summarize this". FRAMES shows the edit for review. Only create a separate object when requested or when the requested output needs a distinct object, such as a new diagram. Place those new objects near the origin.';

/** What an agent is told when the request runs without the web, which only a guest's does. */
export const noWebInstruction = 'You have no web search, cannot open web pages, cannot run shell commands and cannot change project files for this request: a guest made it, and the board’s host has not allowed guests’ requests to use the web. If it needs the web, a command, a change to a file, or a file you could only read with a command, say that and why in your reply, and that the host can turn on Web for guests in the agent’s settings. Do not work around it.';

/**
 * What a mention is told about connectors (ADR 0008). Nothing while the host's connectors are off, so that prompt stays as it was;
 * otherwise what it may use, and for every outside change a link in the reply and, for anything created, a link card.
 */
function connectorInstructions(use: ConnectorUse | undefined, web: boolean): string[] {
  if (!use) return [];
  const aside = web ? ' Web search and reading web pages are not connectors.' : '';
  if (!use.allowed.length) return [`No connector may be used for this request. If it needs an outside service such as Google Docs, say what is missing and that the host can enable it in the agent’s settings; do not work around it.${aside}`];
  return [
    `Only use these connectors for outside services: ${use.allowed.map(connector => connector.name).join(', ')}. If one is missing, name it and say the host can enable it in agent settings. Never bypass restrictions.${aside}`,
    'Make outside changes without asking. Name and link each outside change in your reply, e.g. Edited [Plan](https://example.org/plan). For each item created outside the board, add a link card near the request (add_objects, type link, url, text). Omit outside changes if none.',
  ];
}

/** Experimental placement of standing mention rules. Product adapters default to message. */
export type MentionRulesMode = 'message' | 'system';

/** Identical across agents, boards and mentions: no request data, capabilities or guide catalog. */
export const standingMentionRules = [
  contextInstruction, readInstruction,
  writeInstruction('set to request.taskId', 'board.revision'),
  `If origin is null: ${boardPlacementInstruction} Otherwise: ${originEditInstruction}`,
  behaviorInstruction, debateInstruction, replyInstruction, objectLinkInstruction, voiceInstruction,
].join('\n');

/** The instruction an agent receives for a mention: what was asked, how to use the board, and the minimal context (ADR 0003). */
export function mentionPrompt(payload: MentionPayload, guides: Guide[] = [], rules: MentionRulesMode = 'message', connectors?: ConnectorUse, web = true,
  { imageGeneration = false, peers = [] }: { imageGeneration?: boolean; peers?: readonly AgentPeer[] | undefined } = {}): string {
  const { request, board, origin } = payload;
  const introduction = [
    `${request.from} mentioned @${request.agent} on FRAMES board "${board.title}".`,
    origin === null ? 'Board discussion: use the board as context.'
      : 'origin is the discussed object.',
    ...(peers.length ? [`Other agents on this board: ${peers.map(peer => `@${peer.name}${peer.imageGeneration ? ' (can generate images)' : ''}`).join(', ')}.`] : []),
    // Only a request with an area says so, so every other prompt stays as it was.
    ...(payload.area ? [payload.area.message
      ? `Earlier in this reply chain, someone circled part of the board: area.objects lists what is inside, and view_object with id "${payload.area.message}" shows it.`
      : `The person circled part of the board: area.objects lists what is inside. Before answering, look at it with view_object and id "${request.id}".`] : []),
  ];
  const catalog = guides.length ? [['Guides: skill or read_guide:', ...guides.map(guide => `- ${guide.name}: ${guide.description}`)].join('\n')] : [];
  const context = ['', '<frames-context>', contextJson(payload), '</frames-context>'];
  const outside = [...connectorInstructions(connectors, web), ...(web ? [] : [noWebInstruction])];
  const images = imageInstruction(imageGeneration, peers, request.handoffs ?? 0);
  if (rules === 'system') return [...introduction, images, ...catalog, ...outside, ...context].join('\n');
  return [
    ...introduction,
    contextInstruction,
    readInstruction,
    writeInstruction(`"${request.taskId}"`, board.revision),
    images,
    ...catalog,
    origin === null ? boardPlacementInstruction : originEditInstruction,
    behaviorInstruction,
    replyInstruction,
    objectLinkInstruction,
    voiceInstruction,
    ...outside,
    ...context,
  ].join('\n');
}
