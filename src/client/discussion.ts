import { mentionAt, namesOf } from '../domain/participants';
import { objectName, PENDING_AUTHOR, referencedObject, type Actor, type Area, type Board, type BoardObject, type Discussion, type Folder, type Message } from '../domain/board';
import { agentTasks, type AgentTaskProgress } from '../domain/agent-task';
import { agentChain } from '../domain/agent-mentions';
import { pendingReviews } from './agent-conflicts';

/** Usage reset instants are saved in UTC; each collaborator sees their own local time. */
export function agentResultText(text: string, locale?: string, timeZone?: string): string {
  return text.replace(/((?:usage|rate) limit reached, resets )(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)/g, (whole: string, prefix: string, iso: string) => {
    const date = new Date(iso);
    return Number.isFinite(date.getTime()) ? prefix + date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }) : whole;
  });
}
/** What people call a circled area: the object in it when there is one, or how many there are. */
export function areaLabel(board: Board, { objectIds }: Area): string {
  if (objectIds.length !== 1) return `${objectIds.length} objects`;
  const object = referencedObject(board, objectIds[0]!);
  return object ? objectName(board, object) : '1 object';
}

export type MessagePart = { text: string; mention?: string };
/** A message split into plain text and the mentions it saved, each shown with the person's current name. */
export function messageParts(message: Message, board: Pick<Board, 'participants' | 'history'>): MessagePart[] {
  // A message may address someone by any name they have had, so each mentioned person is matched under all of them.
  const participant = (id: string): Actor | undefined => board.participants[id];
  const addressable = message.mentions.flatMap(id => {
    const actor = participant(id);
    return actor ? namesOf(board, id).map(name => ({ ...actor, name })) : [];
  });
  const parts: MessagePart[] = [];
  let plain = '', i = 0;
  while (i < message.text.length) {
    const actor = mentionAt(message.text, i, addressable);
    if (!actor) { plain += message.text[i++]; continue; }
    if (plain) parts.push({ text: plain }); plain = '';
    parts.push({ text: `@${participant(actor.id)?.name ?? actor.name}`, mention: actor.id }); i += actor.name.length + 1;
  }
  if (plain) parts.push({ text: plain });
  return parts;
}

/** Discussions started from an object, oldest first. */
export const discussionsOf = (board: Board, objectId: string | null): Discussion[] => board.discussions.filter(d => d.origin.objectId === objectId);
/** The origin objects of the conversations in the Discussions list, in the order they began; the board conversation is not among them. */
const originsOf = (board: Board): string[] => [...new Set(board.discussions.map(d => d.origin.objectId).filter(objectId => objectId !== null))];
/** Where the Discussions list shows each conversation: inside its folder, loose below the folders, or under Archived. */
export type DiscussionIndex = { folders: { folder: Folder; conversations: string[] }[]; loose: string[]; archived: string[] };
export function discussionIndex(board: Board): DiscussionIndex {
  // Conversations about removed objects and archived ones wait in one collapsed group, wherever they were filed.
  const settled = (objectId: string) => !board.objects.some(o => o.id === objectId) || discussionsOf(board, objectId).every(d => d.archived);
  const folderOf = (objectId: string) => discussionsOf(board, objectId).findLast(d => d.folderId !== undefined)?.folderId;
  const index: DiscussionIndex = { folders: board.folders.map(folder => ({ folder, conversations: [] })), loose: [], archived: [] };
  for (const objectId of originsOf(board)) {
    const folder = index.folders.find(group => group.folder.id === folderOf(objectId));
    (settled(objectId) ? index.archived : (folder?.conversations ?? index.loose)).push(objectId);
  }
  return index;
}
const nothing: ReadonlySet<string> = new Set();
/** The cleared messages to leave out of view: not a request whose agent change is undecided, nor the request someone opened and its answer. */
export function hiddenMessages(board: Board, cleared: ReadonlySet<string>, requested?: string): ReadonlySet<string> {
  if (!cleared.size) return nothing;
  const hidden = new Set(cleared);
  for (const { requestId } of pendingReviews(board).values()) hidden.delete(requestId);
  if (requested) {
    hidden.delete(requested);
    const answer = agentTasks(board).get(requested)?.result;
    if (answer) hidden.delete(answer.id);
  }
  return hidden;
}

/** Whether anyone has replied to a message, whatever the reader has cleared from view. */
export const hasReply = (board: Board, messageId: string) => board.discussions.some(d => d.messages.some(m => m.replyTo === messageId));

/** Every message about an object in the order they were written; unsaved ones come last. */
const messagesOf = (board: Board, objectId: string | null): Message[] => discussionsOf(board, objectId).flatMap(d => d.messages)
  .map((message, index) => ({ message, index }))
  .sort((a, b) => Number(a.message.authorId === PENDING_AUTHOR) - Number(b.message.authorId === PENDING_AUTHOR) || a.message.createdAt.localeCompare(b.message.createdAt) || a.index - b.index)
  .map(({ message }) => message);

/** A message in view, the replies nested under it and, for a request, the agent working on it. */
export type ThreadMessage = {
  message: Message;
  /** The message it replies to, even when that was cleared. */
  quotes?: Message | undefined;
  /** Replies to it, oldest first. An agent's answer is not among them: it sits under `agent`. */
  replies: ThreadMessage[];
  /** Every reply in its branch, including replies to the answers given there. */
  count: number;
  /** The agent that answered, is answering, or proposed a change for this request. */
  agent?: { name: string; answer?: ThreadMessage; progress?: AgentTaskProgress; proposer?: string };
  /** An agent's message that names another agent too late in a chain to start its task. */
  stopped?: true;
};
export type DiscussionThread = {
  roots: ThreadMessage[];
  /** The messages in view, in the order they were written. */
  messages: Message[];
  /** The messages in view that `/clear` may clear: all but running requests, so their outcome is not lost. */
  clearable: string[];
  /** Whether a request in view is queued or running, which keeps its discussion from being deleted. */
  running: boolean;
};
const runs = (progress?: AgentTaskProgress) => progress?.status === 'queued' || progress?.status === 'active';

/**
 * An object's or the board's discussion as one collaborator sees it: their cleared messages left out
 * (see `hiddenMessages`), replies nested and counted, and each request with its agent's answer and progress.
 */
export function discussionThread(board: Board, objectId: string | null, { cleared, progress, requestId }: {
  cleared: ReadonlySet<string>; progress: ReadonlyMap<string, AgentTaskProgress>; requestId?: string | undefined;
}): DiscussionThread {
  const hidden = hiddenMessages(board, cleared, requestId), written = messagesOf(board, objectId);
  const messages = written.filter(message => !hidden.has(message.id)), inView = new Set(messages.map(message => message.id));
  const byId = new Map(written.map(message => [message.id, message])), tasks = agentTasks(board), chain = agentChain(board);
  const answers = new Map<string, Message>();
  for (const [request, task] of tasks) if (task.result && inView.has(request) && inView.has(task.result.id)) answers.set(request, task.result);
  const answerIds = new Set([...answers.values()].map(message => message.id));
  const children = new Map<string, Message[]>();
  for (const message of messages) {
    if (!message.replyTo || !inView.has(message.replyTo) || answerIds.has(message.id)) continue;
    children.set(message.replyTo, [...children.get(message.replyTo) ?? [], message]);
  }
  const name = (id: string) => board.participants[id]?.name ?? 'Someone';
  function node(message: Message): ThreadMessage {
    const replies = (children.get(message.id) ?? []).map(node);
    const count = replies.reduce((total, reply) => total + 1 + reply.count + (reply.agent?.answer?.count ?? 0), 0);
    const thread: ThreadMessage = { message, quotes: message.replyTo ? byId.get(message.replyTo) : undefined, replies, count, ...chain.stopped(message) && { stopped: true as const } };
    const answer = answers.get(message.id), running = progress.get(message.id), proposer = tasks.get(message.id)?.proposer;
    const agent = answer ? name(answer.authorId) : running?.agentName ?? (proposer && name(proposer));
    if (agent) thread.agent = { name: agent, ...answer && { answer: node(answer) }, ...running && { progress: running }, ...proposer && { proposer } };
    return thread;
  }
  return {
    roots: messages.filter(message => !answerIds.has(message.id) && (!message.replyTo || !inView.has(message.replyTo))).map(node),
    messages,
    clearable: messages.filter(message => !runs(progress.get(message.id))).map(message => message.id),
    running: messages.some(message => runs(progress.get(message.id))),
  };
}
/** Whether someone else wrote this saved message and mentions the collaborator in it. */
export const mentionsMe = (message: Message, me: string) => message.authorId !== me && message.authorId !== PENDING_AUTHOR && message.mentions.includes(me);
/** A message that mentions the collaborator, where it was written and whether they have yet to open it. */
export type MentionedMessage = { message: Message; objectId: string | null; unread: boolean };
/** The messages that mention the collaborator in every discussion, newest first. */
export function mentionList(board: Board, me: string, { cleared, read }: { cleared: ReadonlySet<string>; read: ReadonlySet<string> }): MentionedMessage[] {
  const hidden = hiddenMessages(board, cleared);
  return board.discussions.flatMap(d => d.messages
    .filter(m => mentionsMe(m, me) && !hidden.has(m.id))
    .map(message => ({ message, objectId: d.origin.objectId, unread: !read.has(message.id) })))
    .sort((a, b) => b.message.createdAt.localeCompare(a.message.createdAt));
}

/** An excerpt starts at the beginning unless more than this comes before the mention; then it keeps only the lead. */
const EXCERPT_REACH = 60, EXCERPT_LEAD = 40;
/** A mentioning message from just before the collaborator's mention, so a short excerpt always shows it. */
export function mentionExcerpt(message: Message, me: string, board: Pick<Board, 'participants' | 'history'>): MessagePart[] {
  const parts = messageParts(message, board), at = parts.findIndex(part => part.mention === me);
  const before = parts.slice(0, Math.max(at, 0)).map(part => part.text).join('');
  if (before.length <= EXCERPT_REACH) return parts;
  const lead = before.slice(-EXCERPT_LEAD);
  return [{ text: '…' + lead.slice(lead.indexOf(' ')) }, ...parts.slice(at)];
}

const shownMessages = (discussion: Discussion, hidden: ReadonlySet<string>) => discussion.messages.filter(m => !hidden.has(m.id)).length;
/** How many messages each object with a discussion has, leaving out `hidden` ones. */
export function messageCounts(board: Board, hidden = nothing): Map<string, number> {
  const counts = new Map<string, number>();
  for (const discussion of board.discussions) {
    const { objectId } = discussion.origin;
    if (objectId !== null) counts.set(objectId, (counts.get(objectId) ?? 0) + shownMessages(discussion, hidden));
  }
  return counts;
}
export const messageCount = (board: Board, objectId: string | null, hidden = nothing) => discussionsOf(board, objectId).reduce((n, d) => n + shownMessages(d, hidden), 0);

/** Who removed a discussion's origin, when, and the text it held, from the board history; undefined while it is on the board. */
export function originRemoval(board: Board, discussion: Discussion | undefined): { by: string; at: string; text: string } | undefined {
  if (!discussion) return undefined;
  const { objectId, incarnation } = discussion.origin;
  if (board.objects.some(o => o.id === objectId)) return undefined;
  for (const entry of [...board.history].reverse()) for (const effect of entry.effects) {
    if (effect.target === 'object' && effect.objectId === objectId && !effect.after.exists && (effect.incarnation ?? incarnation) === incarnation) {
      const before = effect.before.value as { content?: { text?: unknown } } | undefined;
      return { by: entry.actorId, at: entry.timestamp, text: typeof before?.content?.text === 'string' ? before.content.text : '' };
    }
  }
  return { by: '', at: '', text: '' };
}

/** What people call a discussion's origin, whether it is on the board or was removed. */
export type OriginName = (type: string, object?: BoardObject) => string;
/** The title of a conversation, and who removed its object when it is gone. */
export function originOf(board: Board, objectId: string | null, discussions: Discussion[], name: OriginName) {
  if (objectId === null) return { title: 'Board discussion', removal: undefined };
  const object = board.objects.find(o => o.id === objectId), removal = object ? undefined : originRemoval(board, discussions[0]);
  return { removal, title: name(object?.type ?? discussions[0]?.origin.type ?? 'object', object ?? referencedObject(board, objectId)) };
}
