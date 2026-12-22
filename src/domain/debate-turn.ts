import type { Tone } from './debate.ts';
import { isRecord } from './validation.ts';

/** What a turn may post, by tone and turn number. Whatever an agent adds beyond this is dropped, so the plan holds even if the prompt is ignored. */
export type Slots = { arguments: number; replies: number; stickers: number; drawings: number; evidence: number; fair: number; plans: number };
const none: Slots = { arguments: 0, replies: 0, stickers: 0, drawings: 0, evidence: 0, fair: 0, plans: 0 };
const JOKE: Slots[] = [{ ...none, arguments: 2 }, { ...none, arguments: 2, replies: 1, stickers: 1 }, { ...none, replies: 1, stickers: 1, drawings: 1 }, { ...none, drawings: 1 }];
const SERIOUS: Slots[] = [
  { ...none, arguments: 1, evidence: 1 }, { ...none, arguments: 1, evidence: 1 },
  { ...none, replies: 2 }, { ...none, replies: 2 },
  { ...none, fair: 1, plans: 1 }, { ...none, fair: 1, plans: 1 },
];
export const turnSlots = (tone: Tone, n: number): Slots => ({ ...(tone === 'joke' ? JOKE : SERIOUS)[n] ?? none });

type Argument = { title?: string; text: string; sources: string[] };
type Evidence = { kind: 'chart' | 'table'; title: string; source: string; rows: { label: string; value: number | string }[] };
type Plan = { title: string; steps: string[] };
export type TurnPosts = {
  tone?: Tone | undefined; title?: string | undefined; sides?: [string, string] | undefined;
  arguments: Argument[]; replies: { to: string; text: string }[]; stickers: { on: string; emoji: string }[];
  drawings: { emoji: string; caption: string }[]; evidence: Evidence[]; fair: string[]; plans: Plan[];
};
export type TurnReading = ({ ok: true } & TurnPosts) | { ok: false; reason: string };

/**
 * The most each part may hold. A joke's limits are what the prompt asks for. A serious turn's prompt asks for less (an argument's title up to 60
 * characters, its text up to 400, a reply up to 280, a plan's title up to 40 and a step up to 90, evidence's title up to 30, a label 16 and a value 10)
 * so that an answer which follows it is never cut: these are the safety limits for one that does not.
 */
const LIMITS = {
  jokeLine: 120, jokeReply: 140, title: 110, heading: 160, argument: 600, seriousReply: 480, label: 28, value: 20,
  planTitle: 80, step: 150, caption: 40, evidenceTitle: 60, sourceId: 128,
};
const clamp = (value: unknown, max: number): string => {
  // Agents sometimes copy the post number they were shown in front of their own words.
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().replace(/^p\d+(?::|\s+-|\s)\s*(?=\S)/i, '') : '';
  if (text.length <= max) return text;
  // Keep whole sentences when at least half of the room is used by them, otherwise whole words.
  const head = text.slice(0, max), stop = [...head.matchAll(/[.!?](?=\s)/g)].at(-1)?.index;
  if (stop !== undefined && stop + 1 >= max / 2) return head.slice(0, stop + 1);
  return head.slice(0, head.lastIndexOf(' ') > max / 2 ? head.lastIndexOf(' ') : max - 1).trimEnd().replace(/[,;:]$/, '') + '…';
};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const STICKER = /^\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*$/u;
// A drawing has at least one emoji and no letters, digits or angle brackets: arrows, signs and spaces are all it may add.
const DRAWING = /^(?=.*\p{Extended_Pictographic})[^\p{L}\p{N}<>&]+$/u;

/** The answer of a turn, read from the first JSON object in what the agent replied. */
function answerObject(reply: string): Record<string, unknown> | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(reply)?.[1];
  const from = reply.indexOf('{'), to = reply.lastIndexOf('}');
  for (const text of [fenced, from >= 0 && to > from ? reply.slice(from, to + 1) : undefined]) {
    if (text === undefined) continue;
    try { const value: unknown = JSON.parse(text.trim()); if (isRecord(value)) return value; } catch { /* Try the next reading. */ }
  }
  return undefined;
}

function evidenceOf(value: unknown): Evidence | undefined {
  if (!isRecord(value) || (value['kind'] !== 'chart' && value['kind'] !== 'table')) return undefined;
  // No source, no evidence: numbers that name no board object are numbers nobody can check.
  const source = clamp(value['source'], LIMITS.sourceId);
  const chart = value['kind'] === 'chart';
  const rows = list(value['rows']).flatMap((row): { label: string; value: number | string }[] => {
    if (!isRecord(row)) return [];
    const label = clamp(row['label'], LIMITS.label), cell = row['value'];
    if (!label) return [];
    if (chart) return typeof cell === 'number' && Number.isFinite(cell) && cell >= 0 ? [{ label, value: cell }] : [];
    const text = clamp(typeof cell === 'number' ? String(cell) : cell, LIMITS.value);
    return text ? [{ label, value: text }] : [];
  }).slice(0, chart ? 6 : 8);
  const title = clamp(value['title'], LIMITS.evidenceTitle);
  return source && title && rows.length ? { kind: value['kind'], title, source, rows } : undefined;
}

/**
 * Reads what a turn posts from the agent's reply: only what the turn's plan allows, cut to length, and nothing that is not a real
 * emoji, number or text. A reply with nothing usable fails the turn, with the reason a person reads on the board.
 */
export function parseTurn(reply: string, tone: Tone | undefined, n: number): TurnReading {
  const answer = answerObject(reply);
  if (!answer) return { ok: false, reason: 'did not answer in the form FRAMES needs' };
  const told = n === 0 && (answer['tone'] === 'joke' || answer['tone'] === 'serious') ? answer['tone'] : undefined;
  const used = tone ?? told ?? 'joke', slots = turnSlots(used, n), joke = used === 'joke';
  const sides = list(answer['sides']).map(side => clamp(side, LIMITS.label));
  const posts: TurnPosts = {
    tone: told, title: n === 0 ? clamp(answer['title'], LIMITS.title) || undefined : undefined,
    sides: n === 0 && sides.length === 2 && sides.every(Boolean) ? [sides[0]!, sides[1]!] : undefined,
    arguments: [], replies: [], stickers: [], drawings: [], evidence: [], fair: [], plans: [],
  };
  if (joke) posts.arguments = list(answer['say']).map(line => clamp(line, LIMITS.jokeLine)).filter(Boolean).map(text => ({ text, sources: [] }));
  else {
    const argument = isRecord(answer['argument']) ? answer['argument'] : undefined, text = clamp(argument?.['text'], LIMITS.argument), title = clamp(argument?.['title'], LIMITS.heading);
    if (argument && (text || title)) posts.arguments = [{ ...(title ? { title } : {}), text: text || title, sources: [...new Set(list(argument['sources']).map(source => clamp(source, LIMITS.sourceId)).filter(Boolean))].slice(0, 2) }];
  }
  posts.replies = [...list(answer['replies']), ...list(answer['reply'])].flatMap(item => {
    const to = isRecord(item) ? clamp(item['to'], 16) : '', text = isRecord(item) ? clamp(item['text'], joke ? LIMITS.jokeReply : LIMITS.seriousReply) : '';
    return to && text ? [{ to, text }] : [];
  });
  posts.stickers = list(answer['sticker']).flatMap(item => {
    const on = isRecord(item) ? clamp(item['on'], 16) : '', emoji = isRecord(item) && typeof item['emoji'] === 'string' ? item['emoji'].trim() : '';
    return on && STICKER.test(emoji) && emoji.length <= 16 ? [{ on, emoji }] : [];
  });
  posts.drawings = [...list(answer['draw']), ...list(answer['drawing'])].flatMap(item => {
    const emoji = isRecord(item) && typeof item['emoji'] === 'string' ? item['emoji'].trim() : '', caption = isRecord(item) ? clamp(item['caption'], LIMITS.caption) : '';
    return emoji && [...emoji].length <= 48 && DRAWING.test(emoji) ? [{ emoji, caption }] : [];
  });
  posts.evidence = list(answer['evidence']).flatMap(item => evidenceOf(item) ?? []);
  posts.fair = list(answer['fair']).map(ref => clamp(ref, 16)).filter(Boolean);
  posts.plans = list(answer['plan']).flatMap(item => {
    const title = isRecord(item) ? clamp(item['title'], LIMITS.planTitle) : '', steps = isRecord(item) ? list(item['steps']).map(step => clamp(step, LIMITS.step)).filter(Boolean).slice(0, 4) : [];
    return steps.length ? [{ title: title || 'Plan', steps }] : [];
  });
  for (const key of ['arguments', 'replies', 'stickers', 'drawings', 'evidence', 'fair', 'plans'] as const) posts[key] = posts[key].slice(0, slots[key]) as never;
  // A sticker or a drawing alone is still a post.
  const posted = (['arguments', 'replies', 'stickers', 'drawings', 'evidence', 'fair', 'plans'] as const).some(key => posts[key].length);
  return posted ? { ok: true, ...posts } : { ok: false, reason: 'did not post anything' };
}
