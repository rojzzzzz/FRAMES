import type { Actor } from './board-model.ts';
import { mentionAt } from './participants.ts';

/** A joke debate is quick and silly; a serious one reads the board and works a question through. */
export type Tone = 'joke' | 'serious';
/** Which of the two sides: 0 is the first agent mentioned, 1 the second. */
export type Side = 0 | 1;
/**
 * How many agent turns a debate takes. Agents never hand work to each other in a debate (`MAX_AGENT_HOPS` stays as it is for
 * everything else): the host starts every turn, so this count is a limit in code, not a request in a prompt.
 */
export const DEBATE_TURNS: Record<Tone, number> = { joke: 4, serious: 6 };
export const MAX_QUESTION_LENGTH = 300;

export type DebateRequest = { agentIds: [string, string]; question: string };

/**
 * Whether a person's message asks for a debate: it starts with `@Agent debate @Agent` and then the question, in either order of
 * agents. With one agent connected, `@Agent debate` and the question is enough and that agent argues both sides.
 * Anything else, such as "debate" later in the message, "debated" or a person as the opponent, is an ordinary mention.
 */
export function parseDebateRequest(text: string, agents: readonly Pick<Actor, 'id' | 'name'>[]): DebateRequest | undefined {
  const actors = agents as Actor[];
  const agentAt = (from: string) => mentionAt(from, 0, actors);
  const start = text.trimStart();
  const first = agentAt(start);
  if (!first) return undefined;
  const afterFirst = start.slice(1 + first.name.length);
  const word = /^[\s,:;]*debate(?![\p{L}\p{N}_-])/iu.exec(afterFirst);
  if (!word) return undefined;
  let rest = afterFirst.slice(word[0].length).replace(/^[\s,:;]+/, '');
  let second = rest.startsWith('@') ? agentAt(rest) : undefined;
  if (second) {
    if (second.id === first.id && agents.length !== 1) return undefined;
    rest = rest.slice(1 + second.name.length);
  } else if (agents.length === 1 && !rest.startsWith('@')) second = first;
  else return undefined;
  const question = rest.replace(/^[\s,:;\-–—]+/, '').trim().slice(0, MAX_QUESTION_LENGTH).trim();
  return /[\p{L}\p{N}]/u.test(question) ? { agentIds: [first.id, second.id], question } : undefined;
}

/** "for fun" makes a debate a joke and "seriously" makes it serious; asking for both, or neither, leaves the judging to the agents. */
export function toneAsked(question: string): Tone | undefined {
  const joke = /(?<![\p{L}\p{N}_])for fun(?![\p{L}\p{N}_])/iu.test(question), serious = /(?<![\p{L}\p{N}_])seriously(?![\p{L}\p{N}_])/iu.test(question);
  return joke === serious ? undefined : joke ? 'joke' : 'serious';
}

/** Where FRAMES placed an object, relative to its section. */
export type Box = { x: number; y: number; width: number; height: number };
export type PostKind = 'argument' | 'reply' | 'evidence' | 'plan' | 'drawing' | 'sticker';
/** One thing a turn put on the board. Agents name earlier posts by `ref`. */
export type Post = {
  /** The board object it is. */
  id: string;
  ref: string;
  turn: number;
  /** The side of whoever posted it. */
  side: Side;
  kind: PostKind;
  /** The column it sits in: a reply sits under the note it answers, on the other side. */
  column: Side;
  /** The `ref` of the post a reply answers or a sticker sits on. */
  to?: string | undefined;
  text: string;
  /** Board objects it names as its sources, each as the object's name when it was posted. */
  sources?: { objectId: string; label: string }[] | undefined;
  /** The side that called this reply a fair point. */
  fair?: Side | undefined;
  /** The bold text box that titles this post, set over it: a note holds one style, so its title is an object of its own. */
  heading?: { id: string } | undefined;
  /** What a table or chart shows, one entry for each of its rows, to tell evidence that shows the same thing. */
  shows?: string[] | undefined;
};
export type Turn = { n: number; side: Side; status: 'running' | 'done' | 'failed'; startedAt: string };
export type Debate = {
  version: 1;
  /** The ID of the message that asked: a debate starts once for each message, which makes the request its own receipt. */
  id: string;
  discussionId: string;
  askerId: string;
  question: string;
  startedAt: string;
  /** The agent for each side; the same agent twice when only one is connected. */
  agents: [string, string];
  /** What each side argues, as its agent named it. */
  labels: [string, string] | undefined;
  title: string;
  sectionId: string;
  /** Set by the question's words, or by the first agent's answer. */
  tone: Tone | undefined;
  /** The tone the asking agent was told, when the person said it in words the question does not carry. */
  asked?: Tone | undefined;
  turns: Turn[];
  /** running: agents are taking turns. voting: everyone may vote. closed: ended with a winner or stopped. */
  status: 'running' | 'voting' | 'closed';
  /** What happened when the turns ended before their number, in plain words. */
  halted?: string | undefined;
  posts: Post[];
  /** One vote for each participant. */
  votes: Record<string, Side>;
  result?: { winner: Side | null; counts: [number, number] } | undefined;
  closed?: 'ended' | 'stopped' | undefined;
  /** Where FRAMES last put each object it placed, to tell the ones someone moved. */
  layout: Record<string, Box>;
};

export function newDebate(
  input: { id: string; discussionId: string; askerId: string; question: string; agents: [string, string]; startedAt: string; sectionId: string;
    fixedTone?: Tone | undefined; asked?: Tone | undefined },
): Debate {
  const { fixedTone, asked, ...rest } = input;
  return { version: 1, ...rest, labels: undefined, title: input.question, tone: fixedTone, ...(asked ? { asked } : {}), turns: [], status: 'running', posts: [], votes: {}, layout: {} };
}

/** How many turns this debate takes, once it is known. Only the first turn can start before that. */
export const turnLimit = (debate: Pick<Debate, 'tone'>): number => debate.tone ? DEBATE_TURNS[debate.tone] : 1;

/**
 * Takes the next turn, if the debate has one: the turn is recorded as running before any agent is asked, so a restart, a
 * retry or a duplicate request can never start it again. Every refusal says why nothing started.
 */
export function startTurn(debate: Debate, at: string): { debate: Debate; turn: Turn } | { problem: 'closed' | 'running' | 'finished' } {
  if (debate.status === 'closed') return { problem: 'closed' };
  if (debate.turns.some(turn => turn.status === 'running')) return { problem: 'running' };
  if (debate.status !== 'running' || debate.turns.length >= turnLimit(debate)) return { problem: 'finished' };
  const n = debate.turns.length, turn: Turn = { n, side: (n % 2) as Side, status: 'running', startedAt: at };
  return { debate: { ...debate, turns: [...debate.turns, turn] }, turn };
}

/** Records how a turn ended. A turn that has ended, or a debate that closed meanwhile, changes nothing. */
export function finishTurn(debate: Debate, n: number, result: { ok: true; tone?: Tone | undefined } | { ok: false; reason: string }): Debate {
  const turn = debate.turns[n];
  if (debate.status === 'closed' || turn?.status !== 'running') return debate;
  const tone = debate.tone ?? (result.ok ? result.tone ?? 'joke' : undefined);
  const turns = debate.turns.map(item => item.n === n ? { ...item, status: result.ok ? 'done' as const : 'failed' as const } : item);
  const next = { ...debate, tone, turns };
  if (!result.ok) return { ...next, status: 'voting', halted: result.reason };
  return { ...next, status: n + 1 >= turnLimit(next) ? 'voting' : 'running' };
}

type Refused<P extends string> = { problem: P };
export const tally = (debate: Pick<Debate, 'votes'>): [number, number] => {
  const counts: [number, number] = [0, 0];
  for (const side of Object.values(debate.votes)) counts[side]++;
  return counts;
};

/** One vote for each participant, changeable until the vote ends. Who may vote is for the caller to check. */
export function castVote(debate: Debate, voter: string, side: Side): Debate | Refused<'not-voting'> {
  if (debate.status !== 'voting') return { problem: 'not-voting' };
  return { ...debate, votes: { ...debate.votes, [voter]: side } };
}

/** The asker ends the vote: the side with more votes wins, and equal votes are a tie. */
export function endVote(debate: Debate, by: string): Debate | Refused<'not-asker' | 'not-voting' | 'closed'> {
  if (by !== debate.askerId) return { problem: 'not-asker' };
  if (debate.status === 'closed') return { problem: 'closed' };
  if (debate.status !== 'voting') return { problem: 'not-voting' };
  const counts = tally(debate);
  return { ...debate, status: 'closed', closed: 'ended', result: { winner: counts[0] === counts[1] ? null : counts[0] > counts[1] ? 0 : 1, counts } };
}

/** The asker stops the debate at any time: no more turns, no winner. */
export function stopDebate(debate: Debate, by: string): Debate | Refused<'not-asker' | 'closed'> {
  if (by !== debate.askerId) return { problem: 'not-asker' };
  if (debate.status === 'closed') return { problem: 'closed' };
  return { ...debate, status: 'closed', closed: 'stopped' };
}

/** The button that votes for a side: "Vote egg" for "The egg". */
export const voteLabel = (label: string) => `Vote ${label.replace(/^the\s+/i, '')}`;

/** What a browser is told of a debate: everything on the section except the text the notes already show. */
export type DebateView = {
  id: string; askerId: string; question: string; title: string; sectionId: string; agents: [string, string]; labels: [string, string] | null;
  tone: Tone | null; status: Debate['status']; closed: Debate['closed'] | null; halted: string | null; result: Debate['result'] | null;
  votes: Record<string, Side>; counts: [number, number];
  turns: { done: number; of: number | null };
  running: { side: Side; activity: string } | null;
  posts: { id: string; ref: string; kind: PostKind; side: Side; column: Side; to: string | null; sources: { objectId: string; label: string }[]; fair: Side | null; text: string }[];
};
