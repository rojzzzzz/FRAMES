import type { Tone } from '../domain/debate.ts';
import { noWebInstruction } from './mention-prompt.ts';
import { isRecord as record } from '../domain/validation.ts';

/** What FRAMES tells an agent for one turn of a debate: the question, the side, and what is on the board so far. */
export type DebatePayload = {
  debate: {
    id: string;
    /** Counted from 0. */
    turn: number;
    /** How many turns the debate takes, once the first answer has judged its tone. */
    of: number | null;
    tone: Tone | null;
    /** The tone the question's words asked for, when they did. */
    asked: Tone | null;
    question: string;
    asker: string;
    agent: string;
    /** The sides as named so far: the first answer names them. */
    sides: { yours: string; theirs: string } | null;
    /** One agent argues both sides when it is the only one connected. */
    alone: boolean;
    posts: { ref: string; from: 'yours' | 'theirs'; kind: string; text: string; sources?: string[] }[];
    board: string;
  };
};

export function isDebatePayload(payload: unknown): payload is DebatePayload {
  return record(payload) && record(payload['debate']) && typeof payload['debate']['turn'] === 'number' && typeof payload['debate']['question'] === 'string';
}

const JOKE: string[] = [
  'Give two one-line arguments of up to 12 words each, funny and kind. Use no tools.\n{"say":["…","…"]}',
  'Give two one-line arguments, one reply to a post of the other side, and one sticker on a post of the other side. Use no tools.\n{"say":["…","…"],"reply":{"to":"<ref>","text":"one line"},"sticker":{"on":"<ref>","emoji":"one emoji"}}',
  'Give one reply to a post of the other side, a sticker on another of their posts, and a silly drawing made of a few emoji and arrows with a caption of up to 5 words. Use no tools.\n{"reply":{"to":"<ref>","text":"one line"},"sticker":{"on":"<ref>","emoji":"one emoji"},"draw":{"emoji":"🦖➜🥚➜🐔","caption":"…"}}',
  'Give a silly drawing made of a few emoji and arrows with a caption of up to 5 words. Use no tools.\n{"draw":{"emoji":"…","caption":"…"}}',
];
const EVIDENCE = '"evidence":{"kind":"chart or table","title":"…","source":"<board object id>","rows":[{"label":"…","value":1}]}';
const READ = 'Read the board and the project first (board_outline, search_board, read_objects, the project\'s files).';
const OPEN = `${READ} Then post one argument: an argument title of up to 60 characters, its text of 3 to 4 sentences, up to 400 characters, and its source. Then post one chart (numbers) or table (words): evidence with a title of up to 30 characters and up to 6 rows, a label of up to 16 characters and a value of up to 10. Use only what you read; give the board object id of each source, and leave out evidence that no object backs.`;
const OPENING = `\n{"argument":{"title":"…","text":"…","sources":["<board object id>"]},${EVIDENCE}}`;
const SERIOUS: string[] = [
  OPEN + OPENING,
  OPEN + OPENING,
  ...[2, 3].map(() => 'Read the other side’s posts, and read what they cite if you need to. Write two replies of 2 to 3 sentences, up to 280 characters each: the first to their argument, the second to their evidence, or to their argument again if they posted no evidence. Each is about the post it answers.\n{"replies":[{"to":"<ref of their argument>","text":"…"},{"to":"<ref of their evidence>","text":"…"}]}'),
  ...[4, 5].map(() => 'Pick the best reply the other side wrote to your posts as a fair point, then write your closing plan: what happens if we choose your side, with a title of up to 40 characters and up to 4 steps of up to 90 characters each.\n{"fair":"<ref of their reply>","plan":{"title":"If we choose …","steps":["…"]}}'),
];
const SHOWN = ' Their evidence is already on the board: show something it does not show, or leave evidence out.';
const TRUTH = 'Never invent a number, date or name: call a guess a guess ("My guess: …"), and say less when you do not know.';

/** The instruction for a debate turn. It is only ever sent for a turn of a debate, so ordinary mentions carry none of it. */
export function debatePrompt(payload: DebatePayload, web = true): string {
  const { turn, tone, asked, question, asker, agent, sides, alone, board } = payload.debate;
  const side = sides ? `"${sides.yours}" against "${sides.theirs}"` : 'the first side you pick';
  const head = [
    `${agent}, you are in a debate on the FRAMES board "${board}", asked by ${asker}: ${question}`,
    `This is your turn ${Math.floor(turn / 2) + 1}${alone ? ', arguing one of the two sides yourself' : ''}. You argue ${side}. Reply with one JSON object and nothing else: FRAMES places it on the board. Do not change the board yourself.`,
  ];
  const first = turn === 0 ? [
    asked ? `The question asked for a ${asked} debate.` : 'Judge the question: a joke if it is silly or playful, serious if it is a real decision or question.',
    'Also name your side and the other in 1 to 3 words each, and a title of up to 40 characters: "tone","title","sides":["yours","theirs"] go first in the object.',
  ] : [];
  const plan = (tone ?? asked ?? 'joke') === 'joke' ? JOKE : SERIOUS;
  const body = tone === null && asked === null && turn === 0
    ? [`If it is a joke:\n${JOKE[0]}`, `If it is serious:\n${SERIOUS[0]}`]
    : [plan[turn] ?? plan[plan.length - 1]!];
  // The second side hears about the other side's evidence only when there is some on the board.
  if (plan === SERIOUS && turn === 1 && payload.debate.posts.some(post => post.from === 'theirs' && post.kind === 'evidence')) body[0] = body[0]!.replace(OPENING, SHOWN + OPENING);
  return [...head, ...first, ...body, TRUTH, ...(web ? [] : [noWebInstruction]), 'Write in the language of the question. Use post numbers such as p1 only in the "to", "on" and "fair" fields, never in your words.',
    '', '<frames-context>', JSON.stringify(payload).replace(/</g, '\\u003c'), '</frames-context>'].join('\n');
}
