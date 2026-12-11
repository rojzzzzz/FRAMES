import fc from 'fast-check';
import { applyRequest, clone, createBoard, setLocal, setConnectionLocal, REACTION_EMOJIS, type Board, type ChangeRequest, type Command } from '../src/domain/board';
import { must, object  } from './helpers';

/** Generators and helpers for property tests of the save path: `diff`, `applyRequest`, `overlay`. */

/** Runs per property. Raise it for a deep check: FRAMES_PROPERTY_RUNS=20000 npx vitest run tests/board-properties.test.ts */
export const RUNS = Math.max(1, Number(process.env['FRAMES_PROPERTY_RUNS']) || 200);
export const actor = { id: 'host-1', name: 'Host', kind: 'human' as const };
const PAINTS = ['#f6e8a6', '#2f5f8f', '#26382f', '#ffffff', 'transparent'];
const word = fc.stringMatching(/^[A-Za-z0-9 ]{0,24}$/);
const title = fc.stringMatching(/^[A-Za-z0-9]{1,24}$/);
const pick = fc.nat(50);
const at = <T>(items: readonly T[], n: number): T | undefined => items.length ? items[n % items.length] : undefined;

/** One unsaved edit, as the browser makes it on its local copy of the board. Indexes pick among what exists. */
export type Edit =
  | { kind: 'title'; title: string } | { kind: 'text'; pick: number; text: string } | { kind: 'move'; pick: number; x: number; y: number }
  | { kind: 'paint'; pick: number; paint: number } | { kind: 'add'; shape: boolean; x: number; y: number } | { kind: 'remove'; pick: number }
  | { kind: 'connect'; from: number; to: number } | { kind: 'label'; pick: number; text: string } | { kind: 'unlink'; pick: number }
  | { kind: 'reorder'; shift: number } | { kind: 'discuss'; pick: number; board: boolean; text: string }
  | { kind: 'reply'; pick: number; text: string } | { kind: 'react'; pick: number; emoji: number } | { kind: 'archive'; pick: number }
  | { kind: 'drop-discussion'; pick: number } | { kind: 'rename'; name: string };
const edit: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({ kind: fc.constant('title' as const), title }),
  fc.record({ kind: fc.constant('text' as const), pick, text: word }),
  fc.record({ kind: fc.constant('move' as const), pick, x: fc.integer({ min: -5000, max: 5000 }), y: fc.integer({ min: -5000, max: 5000 }) }),
  fc.record({ kind: fc.constant('paint' as const), pick, paint: fc.nat(PAINTS.length - 1) }),
  fc.record({ kind: fc.constant('add' as const), shape: fc.boolean(), x: fc.integer({ min: 0, max: 900 }), y: fc.integer({ min: 0, max: 900 }) }),
  fc.record({ kind: fc.constant('remove' as const), pick }),
  fc.record({ kind: fc.constant('connect' as const), from: pick, to: pick }),
  fc.record({ kind: fc.constant('label' as const), pick, text: word }),
  fc.record({ kind: fc.constant('unlink' as const), pick }),
  fc.record({ kind: fc.constant('reorder' as const), shift: fc.nat(9) }),
  fc.record({ kind: fc.constant('discuss' as const), pick, board: fc.boolean(), text: word.filter(t => t.trim() !== '') }),
  fc.record({ kind: fc.constant('reply' as const), pick, text: word.filter(t => t.trim() !== '') }),
  fc.record({ kind: fc.constant('react' as const), pick, emoji: fc.nat(REACTION_EMOJIS.length - 1) }),
  fc.record({ kind: fc.constant('archive' as const), pick }),
  fc.record({ kind: fc.constant('drop-discussion' as const), pick }),
  fc.record({ kind: fc.constant('rename' as const), name: fc.stringMatching(/^[A-Za-z]{3,12}$/) }),
);
export const edits = fc.array(edit, { minLength: 1, maxLength: 12 });

const save = (board: Board, id: string, commands: Command[]) => applyRequest(board, { id, commands }, actor.id);
/** A saved board with objects, a connector, an order and discussions, so edits have something to hit. */
export function savedBoard(): Board {
  let board = createBoard('Start', actor, '2026-01-01T00:00:00.000Z', 'board-1');
  board = save(board, 'seed-1', [
    { type: 'create', object: object('n1') }, { type: 'create', object: object('n2') }, { type: 'create', object: object('s1', 'shape') },
    { type: 'connect', connection: { id: 'c1', ends: { source: { objectId: 'n1', handle: 'right' }, target: { objectId: 'n2', handle: 'left' } }, label: '', style: { stroke: '#26382f', arrow: 'end' } } },
  ]);
  return save(board, 'seed-2', [
    { type: 'discuss', discussion: { id: 'd-board', objectId: null, message: { id: 'm-board', text: 'Hello', mentions: [] } } },
    { type: 'discuss', discussion: { id: 'd-n1', objectId: 'n1', message: { id: 'm-n1', text: 'About n1', mentions: [] } } },
    { type: 'react', messageId: 'm-n1', emoji: '👍', participantId: actor.id, active: true },
  ]);
}

/** Applies edits to a copy of `base` the way the browser does, returning the unsaved local board. Ids it invents start with `prefix`. */
export function applyEdits(base: Board, list: Edit[], prefix = 'e'): Board {
  const local = clone(base);
  list.forEach((e, i) => {
    const key = `${prefix}${i}`, objects = local.objects, links = local.connections, threads = local.discussions;
    if (e.kind === 'title') local.title = e.title;
    else if (e.kind === 'rename') local.participants[actor.id] = { ...must(local.participants[actor.id], 'actor'), name: e.name };
    else if (e.kind === 'text' || e.kind === 'move' || e.kind === 'paint') {
      const target = at(objects, e.pick); if (!target) return;
      const next = e.kind === 'text' ? setLocal(target, 'text', e.text) : e.kind === 'move' ? setLocal(target, 'geometry', { ...target.geometry, x: e.x, y: e.y }) : setLocal(target, 'style', { color: PAINTS[e.paint] === 'transparent' ? '#26382f' : PAINTS[e.paint] });
      local.objects = objects.map(o => o === target ? next : o);
    } else if (e.kind === 'add') {
      local.objects.push({ ...object(key, e.shape ? 'shape' : 'note'), geometry: { x: e.x, y: e.y, width: 240, height: 180, rotation: 0 }, incarnation: 0, revision: 0, versions: {}, provenance: { createdBy: '', createdAt: '', updatedBy: '', updatedAt: '' } } as never);
      local.order.push(key);
    } else if (e.kind === 'remove') {
      const target = at(objects, e.pick); if (!target) return;
      local.objects = objects.filter(o => o !== target); local.order = local.order.filter(v => v !== target.id);
      local.connections = links.filter(c => c.ends.source.objectId !== target.id && c.ends.target.objectId !== target.id);
    } else if (e.kind === 'connect') {
      const a = at(objects, e.from), b = at(objects, e.to); if (!a || !b || a.id === b.id) return;
      local.connections.push({ id: key, ends: { source: { objectId: a.id, handle: 'right' }, target: { objectId: b.id, handle: 'left' } }, label: '', style: { stroke: '#26382f', arrow: 'end' }, incarnation: 0, revision: 0, versions: {}, provenance: { createdBy: '', createdAt: '', updatedBy: '', updatedAt: '' } } as never);
    } else if (e.kind === 'label') {
      const target = at(links, e.pick); if (target) local.connections = links.map(c => c === target ? setConnectionLocal(c, 'label', e.text) : c);
    } else if (e.kind === 'unlink') {
      const target = at(links, e.pick); if (target) local.connections = links.filter(c => c !== target);
    } else if (e.kind === 'reorder') {
      const n = local.order.length; if (n > 1) local.order = [...local.order.slice(e.shift % n), ...local.order.slice(0, e.shift % n)];
    } else if (e.kind === 'discuss') {
      const message = { id: `m-${key}`, text: e.text, mentions: [], authorId: '', createdAt: '2026-01-02T00:00:00.000Z' };
      const board = threads.find(d => d.origin.objectId === null), target = at(objects, e.pick);
      if (e.board || !target) {
        if (board) board.messages.push(message);
        else threads.push({ id: `d-${key}`, origin: { objectId: null, incarnation: 0, type: 'board' }, createdBy: '', createdAt: message.createdAt, messages: [message] });
      } else if (!threads.some(d => d.origin.objectId === target.id)) {
        threads.push({ id: `d-${key}`, origin: { objectId: target.id, incarnation: target.incarnation, type: target.type }, createdBy: '', createdAt: message.createdAt, messages: [message] });
      }
    } else if (e.kind === 'reply') {
      const target = at(threads, e.pick); target?.messages.push({ id: `m-${key}`, text: e.text, mentions: [], authorId: '', createdAt: '2026-01-02T00:00:00.000Z' });
    } else if (e.kind === 'react') {
      const target = at(threads, e.pick)?.messages[0]; if (!target) return;
      const emoji = must(REACTION_EMOJIS[e.emoji], 'REACTION_EMOJIS[e.emoji]'), kept = (target.reactions ?? []).map(r => ({ ...r, participantIds: [...r.participantIds] }));
      const own = kept.find(r => r.emoji === emoji);
      if (!own) kept.push({ emoji: must(emoji, 'emoji'), participantIds: [actor.id] });
      else if (own.participantIds.includes(actor.id)) own.participantIds = own.participantIds.filter(p => p !== actor.id);
      else own.participantIds.push(actor.id);
      const result = kept.filter(r => r.participantIds.length);
      if (result.length) target.reactions = result; else delete target.reactions;
    } else if (e.kind === 'archive') {
      const target = at(threads.filter(d => d.origin.objectId !== null), e.pick); if (!target) return;
      if (target.archived) delete target.archived; else target.archived = { by: actor.id, at: '2026-01-02T00:00:00.000Z' };
    } else if (e.kind === 'drop-discussion') {
      const target = at(threads.filter(d => d.origin.objectId !== null), e.pick); if (target) local.discussions = threads.filter(d => d !== target);
    }
  });
  return local;
}

/** What a collaborator sees of a board, without the bookkeeping the save adds (revisions, authors, times, history). */
export function shown(board: Board) {
  return {
    title: board.title, order: board.order,
    participants: Object.fromEntries(Object.values(board.participants).map(p => [p.id, { name: p.name, icon: p.icon }])),
    objects: board.objects.map(o => ({ id: o.id, type: o.type, name: o.name, content: o.content, geometry: o.geometry, style: o.style, parent: o.parent ?? null })),
    connections: board.connections.map(c => ({ id: c.id, ends: c.ends, label: c.label, style: c.style })),
    discussions: board.discussions.map(d => ({ id: d.id, objectId: d.origin.objectId, archived: !!d.archived,
      messages: d.messages.map(m => ({ id: m.id, text: m.text, mentions: m.mentions, selection: m.selection, replyTo: m.replyTo,
        reactions: m.reactions?.map(r => ({ emoji: r.emoji, participantIds: [...r.participantIds].sort() })).sort((a, b) => a.emoji.localeCompare(b.emoji)) })) }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** Known gap 1: a discussion started on a new object that is deleted before the save. `diff` leaves it out, so the save keeps none of it. */
const startedOnRemovedNewObject = (base: Board, local: Board) => local.discussions.some(d =>
  d.origin.objectId !== null && !base.discussions.some(b => b.id === d.id) && !base.objects.some(o => o.id === d.origin.objectId) && !local.objects.some(o => o.id === d.origin.objectId));
/** Known gap 2: a new discussion archived before the save. `diff` only sends `archive` for saved discussions, so it is saved active. */
const startedAndArchived = (base: Board, local: Board) => local.discussions.some(d => d.archived && !base.discussions.some(b => b.id === d.id));
/** Drafts that hit a known gap; the properties exclude them, and each has its own test pinning today's behaviour. */
export const hitsKnownGap = (base: Board, local: Board) => startedOnRemovedNewObject(base, local) || startedAndArchived(base, local);

/** Malformed input: arbitrary JSON, and valid-looking commands with one field wrecked. */
const junk = fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.double({ noNaN: false }), fc.string(), fc.boolean(), fc.array(fc.jsonValue(), { maxLength: 3 }), fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue(), { maxKeys: 3 }));
const validCommands: Command[] = [
  { type: 'set-title', title: 'T', expected: 0 }, { type: 'create', object: object('x1') },
  { type: 'set', objectId: 'n1', field: 'text', value: 'v', expected: 1, incarnation: 1 }, { type: 'set', objectId: 'n1', field: 'geometry', value: { x: 1 }, expected: 1, incarnation: 1 },
  { type: 'delete', objectId: 'n2', expected: 1, incarnation: 1 }, { type: 'order', order: ['n1', 'n2', 's1'], expected: 1 },
  { type: 'connect', connection: { id: 'c9', ends: { source: { objectId: 'n1', handle: 'top' }, target: { objectId: 's1', handle: 'top' } }, label: '', style: { stroke: '#26382f', arrow: 'none' } } },
  { type: 'set-connection', connectionId: 'c1', field: 'label', value: 'l', expected: 1, incarnation: 1 }, { type: 'disconnect', connectionId: 'c1', expected: 1, incarnation: 1 },
  { type: 'discuss', discussion: { id: 'dx', objectId: 'n2', message: { id: 'mx', text: 'hi', mentions: [] } } },
  { type: 'reply', discussionId: 'd-n1', message: { id: 'my', text: 'hi', mentions: [] } }, { type: 'react', messageId: 'm-n1', emoji: '👀', participantId: actor.id, active: true },
  { type: 'archive', discussionId: 'd-n1', archived: true }, { type: 'delete-discussion', discussionId: 'd-n1' },
  { type: 'rename', participantId: actor.id, name: 'Renamed' }, { type: 'icon', participantId: actor.id, icon: 'x', ifFree: true },
];
/** Replaces one value somewhere inside `value`, picked by `path` choices, with `replacement`. */
function wreck(value: unknown, path: number[], replacement: unknown): unknown {
  if (typeof value !== 'object' || value === null || path.length === 0) return replacement;
  const copy: any = Array.isArray(value) ? [...value] : { ...value }, keys = Object.keys(copy);
  if (!keys.length) return replacement;
  const key = must(keys[must(path[0], 'path[0]') % keys.length], 'keys[path[0] % keys.length]');
  if (path.length === 1 || typeof copy[key] !== 'object') copy[key] = replacement; else copy[key] = wreck(copy[key], path.slice(1), replacement);
  return copy;
}
const wreckedCommand: fc.Arbitrary<unknown> = fc.tuple(fc.nat(validCommands.length - 1), fc.array(fc.nat(9), { minLength: 1, maxLength: 3 }), junk)
  .map(([n, path, replacement]) => wreck(clone(validCommands[n]), path, replacement));
export const malformedRequest: fc.Arbitrary<unknown> = fc.oneof(
  fc.jsonValue(),
  fc.record({ id: junk, commands: junk }),
  fc.record({ id: fc.constant('bad-1'), commands: fc.array(fc.oneof(wreckedCommand, junk), { minLength: 1, maxLength: 4 }) }),
  fc.record({ id: fc.constant('bad-2'), commands: fc.array(wreckedCommand, { minLength: 1, maxLength: 3 }), revert: junk, expectedRevision: junk, resolve: junk }),
);
