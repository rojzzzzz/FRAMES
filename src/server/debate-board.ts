import { createHash } from 'node:crypto';
import { BOARD_PALETTE, createObject } from '../domain/object-defaults.ts';
import { canvasGeometry, objectName, versionOf, type Board, type BoardObject, type Command, type NewAsset, type NewObject } from '../domain/board.ts';
import type { Box, Debate, Post, PostKind, Side, Turn } from '../domain/debate.ts';
import { FRAME, SECTION_WIDTH, noteHeight, stack, stickerBox, tableHeight, textBoxHeight, type LayoutItem } from '../domain/debate-layout.ts';
import type { TurnPosts } from '../domain/debate-turn.ts';

/** The colour of each side's notes, drawn from the board's own palette. */
const SIDE_FILL: Record<Side, string> = { 0: BOARD_PALETTE.amber, 1: BOARD_PALETTE.lilac };
/** The stronger colour of each side, for its closing plan and its bars. */
const SIDE_BAR: Record<Side, string> = { 0: '#f2c14e', 1: '#a491f7' };
const SECTION = '__section';
const short = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 10);
/** The prefix of every object ID a debate makes. */
export const debatePrefix = (debateId: string) => `debate-${short(debateId)}`;
export const sectionIdOf = (debateId: string) => `${debatePrefix(debateId)}-section`;

const same = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const boxOf = (object: BoardObject): Box => ({ x: object.geometry.x, y: object.geometry.y, width: object.geometry.width, height: object.geometry.height });
const escapeXml = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);

/** A bar chart as a picture: the board shows pictures of the kind it can already save, and a chart is only its numbers. */
const fitted = (text: string, room: number) => [...text].length <= room ? text : [...text].slice(0, Math.max(1, room - 1)).join('').trimEnd() + '…';

export function chartSvg(title: string, rows: { label: string; value: number }[], side: Side): string {
  // Bars run sideways so a label of 16 characters has a column of its own.
  const width = 300, height = 200, top = 44, labelRoom = 112, start = 14 + labelRoom + 6, longest = width - start - 14 - 34;
  const max = Math.max(...rows.map(row => row.value), 1), pitch = Math.min(30, (height - top - 10) / rows.length), bar = Math.round(pitch * 0.62);
  const bars = rows.map((row, index) => {
    const y = top + pitch * index + (pitch - bar) / 2, long = Math.max(row.value > 0 ? 3 : 0, Math.round((row.value / max) * longest)), middle = (y + bar / 2 + 4.5).toFixed(1);
    return `<text x="14" y="${middle}" font-size="13">${escapeXml(fitted(row.label, 16))}</text>`
      + `<rect x="${start}" y="${y.toFixed(1)}" width="${long}" height="${bar}" rx="3" fill="${SIDE_BAR[side]}"/>`
      + `<text x="${start + long + 6}" y="${middle}" font-size="13" font-weight="700">${escapeXml(String(row.value))}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Segoe UI, system-ui, sans-serif" fill="#16171a">`
    + `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="#ffffff" stroke="#70776e"/>`
    + `<text x="14" y="28" font-size="14" font-weight="700">${escapeXml(fitted(title, 38))}</text>${bars}</svg>`;
}

const showing = (label: string, value: number | string) => `${label}|${value}`.toLowerCase().replace(/\s+/g, ' ');
/** Whether most of the rows of one piece of evidence are the rows of another. */
const repeats = (shows: readonly string[], other: readonly string[] | undefined) => !!other && shows.filter(row => other.includes(row)).length * 2 > shows.length;
const cell = (text: string) => text.replace(/[\\|]/g, char => '\\' + char).replace(/\r?\n/g, '<br>');
/** A table shape keeps its cells as a Markdown table. */
const tableText = (rows: string[][]) => {
  const line = (row: string[]) => `| ${row.map(cell).join(' | ')} |`;
  return [line(rows[0]!), line(rows[0]!.map(() => '---')), ...rows.slice(1).map(line)].join('\n');
};

type Made = { post: Omit<Post, 'ref' | 'turn' | 'side'> & { ref?: string }; object: NewObject; width: number; height: number; indent: number; heading?: { object: NewObject; height: number } };
/** The text size of the bold title over an argument or a plan, and over a table. */
const HEADING = { large: 18, small: 16 } as const;
export type Composed = { commands: Command[]; debate: Debate; problem?: undefined } | { problem: 'section' };

/** Where a new section goes: below everything on the board, left aligned with it. */
function sectionPlace(board: Board): { x: number; y: number } {
  const boxes = board.objects.filter(object => !object.parent).map(object => canvasGeometry(board, object.id));
  if (!boxes.length) return { x: 0, y: 80 };
  return { x: Math.min(...boxes.map(box => box.x)), y: Math.max(...boxes.map(box => box.y + box.height)) + 140 };
}

/** The commands that start a debate: its section, which grows as turns are posted. */
export function sectionCommand(board: Board, debate: Debate): Command {
  const place = sectionPlace(board);
  return { type: 'create', object: createObject(debate.sectionId, 'section', { text: debate.title, ...place, width: SECTION_WIDTH, height: FRAME.header + 120 + FRAME.footer, parent: null }) };
}

/**
 * Turns what an agent posted into board commands: each thing becomes an object of the kind the board already has, sized to its text
 * and set where the stack of its column puts it. An object a person moved stays where they left it; one they deleted is left out.
 * `addAsset` stores a chart's picture.
 */
export async function composeTurn(input: {
  board: Board; debate: Debate; turn: Turn; posts: TurnPosts; labels: [string, string]; addAsset: (svg: string, name: string) => Promise<NewAsset>;
}): Promise<Composed> {
  const { board, debate, turn, posts, labels } = input;
  const section = board.objects.find(object => object.id === debate.sectionId);
  if (!section) return { problem: 'section' };
  const prefix = debatePrefix(debate.id), side = turn.side, fresh: Made[] = [];
  const known = new Map<string, Post>(debate.posts.map(post => [post.ref, post]));
  const next = () => `p${debate.posts.length + fresh.length + 1}`;
  let counter = 0;
  const id = () => `${prefix}-t${turn.n}-${++counter}`;
  const commands: Command[] = [];
  const target = (ref: string): Post | undefined => known.get(ref);
  const alive = (post: Post) => board.objects.some(object => object.id === post.id && object.parent === section.id);
  const style = (extra: Record<string, unknown> = {}) => ({ fill: SIDE_FILL[side], stroke: 'transparent', color: BOARD_PALETTE.ink, textSize: FRAME.textSize, ...extra });
  const add = (kind: PostKind, column: Side, text: string, make: (id: string, height: number) => NewObject, extra: { to?: string; sources?: Post['sources']; shows?: string[]; heading?: { text: string; fill: string; size: number }; width: number; height: number; indent?: number }) => {
    const objectId = id(), ref = next(), object = make(objectId, extra.height);
    // A note has one text style, so a bold title is a text box of its own, set over the note.
    const heading = extra.heading && (() => {
      const headingId = id(), height = textBoxHeight(extra.heading.text, extra.width, extra.heading.size, true);
      const { text: words, fill, size } = extra.heading;
      return { id: headingId, height, object: createObject(headingId, 'text', { text: words, width: extra.width, height, parent: section.id,
        style: { fill, stroke: 'transparent', color: BOARD_PALETTE.ink, textSize: size, textStyle: 'bold', textAlign: 'left' } }) };
    })();
    const post: Post = { id: objectId, ref, turn: turn.n, side, kind, column, text, ...(extra.to ? { to: extra.to } : {}),
      ...(extra.sources?.length ? { sources: extra.sources } : {}), ...(extra.shows ? { shows: extra.shows } : {}), ...(heading ? { heading: { id: heading.id } } : {}) };
    fresh.push({ post, object, width: extra.width, height: extra.height, indent: extra.indent ?? 0, ...(heading ? { heading: { object: heading.object, height: heading.height } } : {}) });
    known.set(ref, post);
    return post;
  };
  const noteAt = (width: number, text: string, extra: Record<string, unknown> = {}) => (objectId: string, height: number) =>
    createObject(objectId, 'note', { text, width, height, parent: section.id, style: style(extra) });
  const sourcesOf = (ids: string[]) => ids.flatMap(sourceId => {
    const object = board.objects.find(item => item.id === sourceId);
    return object && !sourceId.startsWith(prefix) ? [{ objectId: sourceId, label: objectName(board, object) }] : [];
  });

  for (const argument of posts.arguments) {
    const title = argument.title && argument.title !== argument.text ? argument.title : undefined, text = title ? `${title}\n\n${argument.text}` : argument.text;
    const height = noteHeight(argument.text, FRAME.columnWidth);
    add('argument', side, text, noteAt(FRAME.columnWidth, argument.text), { width: FRAME.columnWidth, height, sources: sourcesOf(argument.sources), ...(title ? { heading: { text: title, fill: SIDE_FILL[side], size: HEADING.large } } : {}) });
  }
  for (const evidence of posts.evidence) {
    // Evidence must name an object on the board; one that names nothing real is left out.
    const source = sourcesOf([evidence.source]);
    if (!source.length) continue;
    // The second side shows something else, or nothing: the same rows under another title are the same evidence.
    const shows = evidence.rows.map(row => showing(row.label, row.value));
    if ([...known.values()].some(post => post.kind === 'evidence' && repeats(shows, post.shows))) continue;
    if (evidence.kind === 'chart') {
      const rows = evidence.rows.map(row => ({ label: row.label, value: Number(row.value) }));
      const asset = await input.addAsset(chartSvg(evidence.title, rows, side), `${evidence.title}.svg`);
      commands.push({ type: 'asset', asset });
      add('evidence', side, `${evidence.title}: ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`, objectId => ({
        ...createObject(objectId, 'image', { width: FRAME.columnWidth, height: 200, parent: section.id }), content: { text: '', assetId: asset.id } }),
        { width: FRAME.columnWidth, height: 200, sources: source, shows });
    } else {
      const rows = evidence.rows.map(row => [row.label, String(row.value)]);
      const height = tableHeight(rows, FRAME.columnWidth);
      add('evidence', side, `${evidence.title}: ${evidence.rows.map(row => `${row.label} ${row.value}`).join(', ')}`, objectId =>
        createObject(objectId, 'shape', { text: tableText(rows), shape: 'table', width: FRAME.columnWidth, height, parent: section.id, style: { fill: BOARD_PALETTE.paper, stroke: BOARD_PALETTE.boundary, color: BOARD_PALETTE.ink, textSize: FRAME.tableSize } }),
        { width: FRAME.columnWidth, height, sources: source, shows, heading: { text: evidence.title, fill: 'transparent', size: HEADING.small } });
    }
  }
  const latest = (kind: PostKind, notBy: Side) => [...known.values()].reverse().find(post => post.kind === kind && post.side !== notBy && (alive(post) || post.turn === turn.n));
  /**
   * Where each reply goes. In a joke it is the post the agent named, or the other side's latest argument. In a serious debate a reply answers
   * the other side's argument or its evidence, one reply each: both columns fill evenly and a reply never answers another reply. They go
   * where they name when that is two different such posts, else the first to the argument and the second to the evidence (both to the
   * argument when there is no evidence).
   */
  function replyTargets(): { text: string; to: Post }[] {
    if ((debate.tone ?? posts.tone ?? 'joke') !== 'serious') {
      return posts.replies.flatMap(reply => {
        const answered = target(reply.to);
        const to = answered && answered.kind !== 'sticker' && answered.side !== side && (alive(answered) || answered.turn === turn.n) ? answered : latest('argument', side);
        return to ? [{ text: reply.text, to }] : [];
      });
    }
    const options = (['argument', 'evidence'] as const).flatMap(kind => latest(kind, side) ?? []);
    if (!options.length) return [];
    // The replies came in the order the prompt asks for: the first to the argument, the second to the evidence. They go where they name
    // when that is two different posts of the other side; otherwise by that order, so a reply's text never lands on a post it was not written for.
    const named = posts.replies.map(reply => options.find(option => option.ref === reply.to));
    const asNamed = named.every(Boolean) && new Set(named).size === named.length;
    return posts.replies.map((reply, index) => ({ text: reply.text, to: asNamed ? named[index]! : options[Math.min(index, options.length - 1)]! }));
  }
  for (const { text, to } of replyTargets()) {
    const width = FRAME.columnWidth - FRAME.indent, height = noteHeight(text, width);
    add('reply', to.column, text, noteAt(width, text), { to: to.ref, width, height, indent: FRAME.indent });
  }
  for (const sticker of posts.stickers) {
    const on = target(sticker.on);
    const to = on && on.kind !== 'sticker' && on.side !== side ? on : latest('argument', side);
    if (!to) continue;
    add('sticker', to.column, sticker.emoji, objectId => createObject(objectId, 'sticker', { text: sticker.emoji, width: FRAME.sticker, height: FRAME.sticker, parent: section.id }), { to: to.ref, width: FRAME.sticker, height: FRAME.sticker });
  }
  for (const drawing of posts.drawings) {
    const text = drawing.caption ? `${drawing.emoji}\n${drawing.caption}` : drawing.emoji, height = noteHeight(text, FRAME.columnWidth, 28);
    add('drawing', side, text, objectId => createObject(objectId, 'text', { text, width: FRAME.columnWidth, height, parent: section.id, style: { fill: 'transparent', stroke: 'transparent', color: BOARD_PALETTE.ink, textSize: 28, textAlign: 'center' } }), { width: FRAME.columnWidth, height });
  }
  for (const plan of posts.plans) {
    const steps = plan.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'), height = textBoxHeight(steps, FRAME.columnWidth, 15);
    add('plan', side, [plan.title, steps].join('\n'), objectId => createObject(objectId, 'text', { text: steps, width: FRAME.columnWidth, height, parent: section.id, style: { fill: BOARD_PALETTE.paper, stroke: SIDE_BAR[side], color: BOARD_PALETTE.ink, textSize: 15, textAlign: 'left' } }),
      { width: FRAME.columnWidth, height, heading: { text: plan.title, fill: 'transparent', size: HEADING.large } });
  }
  // A fair point goes to a reply the other side wrote; without a valid one, to the best they have.
  let fair: Post | undefined;
  for (const ref of posts.fair) {
    const marked = target(ref);
    fair = marked && marked.kind === 'reply' && marked.side !== side ? marked : [...known.values()].reverse().find(post => post.kind === 'reply' && post.side !== side && (alive(post) || post.turn === turn.n));
  }

  const marked = <T extends { id: string }>(post: T): T => post.id === fair?.id ? { ...post, fair: side } : post;
  const posted = [...debate.posts.map(marked), ...fresh.map(({ post }) => marked(post))] as Post[];
  const madeById = new Map(fresh.map(item => [item.post.id, item]));
  const existing = new Map(board.objects.filter(object => object.parent === section.id).map(object => [object.id, object]));
  const present = posted.filter(post => madeById.has(post.id) || existing.has(post.id));
  const refToId = new Map(posted.map(post => [post.ref, post.id]));
  const stuck = new Set(present.filter(post => {
    const object = existing.get(post.id);
    return object && debate.layout[post.id] && !same(boxOf(object), debate.layout[post.id]!);
  }).map(post => post.id));
  // The title of a post sits over it, as high as it is; one a person moved, or deleted, takes no room.
  const titleOf = (post: Post): { id: string; height: number; object?: NewObject; moved: boolean } | undefined => {
    if (!post.heading) return undefined;
    const made = madeById.get(post.id)?.heading;
    if (made) return { id: post.heading.id, height: made.height, object: made.object, moved: false };
    const object = existing.get(post.heading.id);
    return object ? { id: post.heading.id, height: object.geometry.height, moved: !!debate.layout[post.heading.id] && !same(boxOf(object), debate.layout[post.heading.id]!) } : undefined;
  };
  const roomFor = (post: Post) => { const title = titleOf(post); return title && !title.moved ? title.height : 0; };
  const items: LayoutItem[] = present.filter(post => post.kind !== 'sticker').map(post => {
    const made = madeById.get(post.id), object = existing.get(post.id);
    const stickers = present.some(other => other.kind === 'sticker' && refToId.get(other.to ?? '') === post.id);
    return { id: post.id, kind: post.kind, column: post.column, to: refToId.get(post.to ?? ''), width: made?.width ?? object!.geometry.width, height: made?.height ?? object!.geometry.height,
      indent: made?.indent ?? Math.max(0, object!.geometry.x - FRAME.padding - post.column * (FRAME.columnWidth + FRAME.gutter)),
      above: (stickers ? 26 : 0) + roomFor(post), below: (post.sources?.length ? FRAME.chip : 0) + (post.fair !== undefined ? FRAME.fair : 0) };
  });
  const { boxes, height } = stack(items, stuck);
  const layout: Record<string, Box> = { ...debate.layout };
  const put = (id: string, box: Box, made: NewObject | undefined) => {
    layout[id] = box;
    const object = existing.get(id);
    if (made) commands.push({ type: 'create', object: { ...made, geometry: { ...made.geometry, ...box } } });
    else if (object && !same(boxOf(object), box)) commands.push({ type: 'set', objectId: object.id, field: 'geometry', value: box, expected: versionOf(object, 'geometry'), incarnation: object.incarnation });
  };
  const place = (post: Post, box: Box) => {
    put(post.id, box, madeById.get(post.id)?.object);
    const title = titleOf(post);
    if (title && !title.moved) put(title.id, { x: box.x, y: box.y - title.height, width: box.width, height: title.height }, title.object);
  };
  for (const post of present) if (post.kind !== 'sticker' && boxes[post.id]) place(post, boxes[post.id]!);
  // A title stays with its post: it follows one a person moved, and goes when they deleted the post.
  for (const post of present) {
    const title = titleOf(post), body = existing.get(post.id);
    if (post.kind !== 'sticker' && !boxes[post.id] && title && !title.moved && body) put(title.id, { x: body.geometry.x, y: body.geometry.y - title.height, width: body.geometry.width, height: title.height }, undefined);
  }
  for (const post of posted) {
    const title = post.heading && !madeById.has(post.id) && !existing.has(post.id) ? existing.get(post.heading.id) : undefined;
    if (title && !(debate.layout[title.id] && !same(boxOf(title), debate.layout[title.id]!))) commands.push({ type: 'delete', objectId: title.id, expected: title.revision, incarnation: title.incarnation });
  }
  for (const post of present.filter(item => item.kind === 'sticker')) {
    const on = refToId.get(post.to ?? ''), onPost = posted.find(item => item.id === on), onBox = on ? boxes[on] ?? (existing.get(on) ? boxOf(existing.get(on)!) : undefined) : undefined;
    const moved = existing.get(post.id) && debate.layout[post.id] && !same(boxOf(existing.get(post.id)!), debate.layout[post.id]!);
    // The sticker sits on the corner of the whole card, its title included.
    const card = onBox && onPost && boxes[onPost.id] ? { ...onBox, y: onBox.y - roomFor(onPost), height: onBox.height + roomFor(onPost) } : onBox;
    if (card && !moved) put(post.id, stickerBox(card), madeById.get(post.id)?.object);
  }
  // Everything lands in order: assets before the objects that name them, then new objects, then moved ones.
  commands.sort((a, b) => rank(a) - rank(b));
  const needed = Math.max(height, FRAME.header + 120 + FRAME.footer);
  const resized = !debate.layout[SECTION] || same(boxOf(section), debate.layout[SECTION]!);
  if (resized && section.geometry.height !== needed) commands.push({ type: 'set', objectId: section.id, field: 'geometry', value: { height: needed }, expected: versionOf(section, 'geometry'), incarnation: section.incarnation });
  layout[SECTION] = resized ? { ...boxOf(section), height: needed } : debate.layout[SECTION]!;
  if (posts.title && turn.n === 0) commands.push({ type: 'set', objectId: section.id, field: 'text', value: posts.title, expected: versionOf(section, 'text'), incarnation: section.incarnation });
  return { commands, debate: { ...debate, posts: posted, layout, labels: debate.labels ?? labels, title: turn.n === 0 && posts.title ? posts.title : debate.title } };
}
const rank = (command: Command) => command.type === 'asset' ? 0 : command.type === 'create' ? 1 : command.type === 'delete' ? 3 : 2;
