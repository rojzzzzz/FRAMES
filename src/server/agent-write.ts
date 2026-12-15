import { createObject, objectSize, CONNECTOR_STYLE } from '../domain/object-defaults.ts';
import { idPattern, isRecord as record } from '../domain/validation.ts';
import { createHash, randomUUID } from 'node:crypto';
import { CONNECTION_FIELDS, OBJECT_FIELDS, SHAPE_KINDS, OBJECT_SIZE_LIMITS, MAX_COORDINATE, PAINT_PATTERN, CONNECTOR_PAINT_PATTERN, TEXT_SIZE_LIMITS, TEXT_STYLES, TEXT_ALIGNMENTS, STROKE_PATTERNS, canonicalJson, valueAt, versionOf, type Actor, type AgentConflict, type Board, type BoardObject, type Command, type Connection, type Field, type Geometry, type Handle, type NewObject } from '../domain/board.ts';
import { invalid, missing, nextPosition, WriteError, writeLimit, type ObjectInput, type WritePlan } from './agent-write-common.ts';
import { attachAsset, editDocument } from './agent-asset.ts';
import { array as arraySchema, choice, findProblem, id, integer, number, object as objectSchema, string, type Problem, type Schema } from './agent-schema.ts';
import type { ProjectStore } from './store.ts';
import { REACTION_EMOJIS, type ReactionEmoji } from '../domain/board.ts';
import { isNewObject } from '../domain/board.ts';
import { fitAgentText } from './agent-text.ts';
import { isLinkAddress, MAX_LINK_TITLE_LENGTH, unfetchedLinkContent } from '../domain/link.ts';

const commandTypes = ['create', 'set', 'delete', 'order', 'connect', 'set-connection', 'disconnect'];

const object = (properties: Record<string, Schema>, required: string[] = []): Schema => objectSchema(properties, required);
const writeArray = (items: Schema, minItems = 0): Schema => arraySchema(items, minItems, writeLimit);
const coordinate = { ...number, minimum: -MAX_COORDINATE, maximum: MAX_COORDINATE };
const paint = { type: 'string', pattern: PAINT_PATTERN.source };
const size = ({ min, max }: { min: number; max: number }): Schema => ({ ...number, minimum: min, maximum: max });
const placement = { x: coordinate, y: coordinate, width: size(OBJECT_SIZE_LIMITS.width), height: size(OBJECT_SIZE_LIMITS.height), parent: { anyOf: [id, choice([null])] } };
const style = object({
  fill: paint, stroke: paint, color: paint, textStyle: choice(TEXT_STYLES), textAlign: choice(TEXT_ALIGNMENTS),
  textSize: integer(TEXT_SIZE_LIMITS.min, TEXT_SIZE_LIMITS.max), textOpacity: integer(0, 100), strokePattern: choice(STROKE_PATTERNS), strokeWidth: integer(1, 32), fillTransparency: integer(0, 100),
});
const types = ['note', 'text', 'shape', 'sticker', 'section', 'group'];
const fields = { name: string(120), type: choice(types), text: string(200_000), shape: choice(SHAPE_KINDS), rotation: { ...number, minimum: 0, exclusiveMaximum: 360 }, style, ...placement };
/** A link card is added with its address; every other field of an object is in `fields`. */
const newObjectFields = { ...fields, type: choice([...types, 'link']), url: string(2048) };
const sides: Handle[] = ['top', 'right', 'bottom', 'left'];
const edgeFields = { from: id, to: id, label: string(1000), arrow: choice(['none', 'end', 'both']), fromSide: choice(sides), toSide: choice(sides) };
const edge = object(edgeFields, ['from', 'to']);
const point = object({ x: coordinate, y: coordinate }, ['x', 'y']);
const arrow = object({ from: point, to: point, name: string(120), stroke: { type: 'string', pattern: CONNECTOR_PAINT_PATTERN.source } }, ['from', 'to']);
const tool = (description: string, properties: Record<string, Schema>, required: string[] = []) =>
  ({ description, inputSchema: object({ basedOn: integer(0), taskId: id, ...properties }, ['basedOn', ...required]) });

export const writeTools = {
  react: tool('Add or remove your emoji reaction on a message in the discussion that mentioned you. Send that mention\'s taskId.', {
    messageId: id, emoji: choice(REACTION_EMOJIS), active: { type: 'boolean' },
  }, ['messageId', 'emoji', 'active']),
  create_diagram: tool('Create a diagram of connected nodes, laid out by the host, with an optional section, in one change. `direction`: `right` (default) or `down`. `at`: the top-left corner; by default 80 units right of the rightmost object, at y 40. Pass it to place the diagram beside related work.', {
    nodes: writeArray(object({ ref: id, ...fields }, ['ref']), 1), edges: writeArray(edge), section: string(200_000),
    at: object({ x: coordinate, y: coordinate }, ['x', 'y']), direction: choice(['right', 'down']),
  }, ['nodes']),
  add_objects: tool('Add positioned board objects and connectors. For annotations, view_object first, then use its mapping to place arrows from/to board coordinates. Arrows are editable pen strokes above the content; the image/document is untouched. Use text objects for labels and transparent circle shapes to circle features. A `link` card takes `url` and a `text` title; FRAMES fetches no page for it.', {
    objects: writeArray(object({ ref: id, ...newObjectFields }, ['type', 'x', 'y'])), connectors: writeArray(edge), arrows: writeArray(arrow),
  }, ['objects']),
  update_objects: tool('Edit or remove existing objects and connectors in one change.', {
    objects: writeArray(object({ id, ...fields }, ['id'])), connectors: writeArray(object({ id, ...edgeFields, stroke: { type: 'string', pattern: CONNECTOR_PAINT_PATTERN.source } }, ['id'])), remove: writeArray(id),
  }, ['objects']),
  attach_asset: tool('Attach an image, Markdown or HTML file. Send either name and text (inline HTML, Markdown or SVG), or path alone. Paths may name project files outside .frames, images in .frames/renders, or images generated by this board\'s Codex session; never the agent\'s scratch/temp folder. With objectId of a document and an image path, the image becomes available to the document under `as`.', {
    path: string(32_767), name: string(255, { description: 'File name with its extension, e.g. timer.html or notes.md.' }), text: string(1_000_000), objectId: id, as: string(200), ...placement,
  }),
  edit_document: tool('Replace text in the source of a Markdown or HTML document. Each old text must occur exactly once; pairs apply in order and all-or-nothing.', {
    id, edits: writeArray(object({ old: string(1_000_000), new: string(1_000_000) }, ['old', 'new']), 1),
  }, ['id', 'edits']),
  apply_changes: tool('Apply raw board commands with their expected revisions in one change.', {
    commands: writeArray({ type: 'object', properties: { type: choice(commandTypes) }, required: ['type'] }, 1),
  }, ['commands']),
};

type ToolName = keyof typeof writeTools;
type EdgeInput = { from?: string; to?: string; label?: string; arrow?: Connection['style']['arrow']; fromSide?: Handle; toSide?: Handle; stroke?: string };
/** Rejects arguments the tool's schema does not accept, saying where. */
export function validate(schema: Schema, value: unknown) {
  const problem: Problem | undefined = findProblem(schema, value, 'arguments', { order: 'given' });
  if (problem?.tooLarge === 'items') throw new WriteError(413, 'too_large', 'Too many items in the call.', { limit: problem.limit });
  if (problem?.tooLarge === 'text') throw new WriteError(413, 'too_large', 'Text exceeds the tool limit.', { limit: problem.limit, path: problem.path });
  if (problem) invalid(problem.path, problem.say);
}

export async function writeAgentTool(store: ProjectStore, participantId: string, profileFor: (board: Board) => Pick<Actor, 'name' | 'kind'>,
  requestId: string, toolName: unknown, input: unknown, task: unknown) {
  const taskId = task ?? (record(input) ? input['taskId'] : undefined);
  const argumentsForReceipt = record(input) ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'taskId')) : input;
  const fingerprint = createHash('sha256').update(canonicalJson([toolName, taskId, argumentsForReceipt])).digest('hex');

  return store.changeAgent(participantId, async board => {
    if (typeof toolName !== 'string' || !Object.hasOwn(writeTools, toolName)) {
      throw new WriteError(404, 'unknown_tool', 'There is no tool called ' + JSON.stringify(toolName) + '.');
    }
    const earlier = board.history.find(entry => entry.id === requestId);
    if (earlier) {
      if (earlier.actorId !== participantId || (earlier.agentReceipt ? earlier.agentReceipt.fingerprint !== fingerprint : toolName !== 'apply_changes')) {
        throw new WriteError(409, 'request_conflict', 'This requestId was already used for another change. Send a new one.');
      }
      return { result: earlier.agentReceipt?.result ?? { revision: earlier.revision } };
    }
    const name = toolName as ToolName;
    validate(writeTools[name].inputSchema, input);
    if (taskId !== undefined && (typeof taskId !== 'string' || !idPattern.test(taskId))) invalid(task === undefined ? 'arguments/taskId' : 'taskId', 'send an ID of letters, digits, and _ . : -');
    const args = input as Record<string, unknown>;
    const basedOn = args['basedOn'] as number;
    if (basedOn > board.revision) invalid('arguments/basedOn', 'basedOn is newer than the board.');
    if (name === 'react') {
      const discussion = board.discussions.find(item => item.messages.some(message => message.id === taskId &&
        board.participants[message.authorId]?.kind === 'human' && message.mentions.includes(participantId)));
      if (!discussion?.messages.some(message => message.id === args['messageId'])) {
        throw new WriteError(403, 'reaction_refused', 'React only to messages in the discussion of a saved human mention addressed to you. Send that mention’s taskId.');
      }
    }
    const plan = await (name === 'react' ? Promise.resolve<WritePlan>({ commands: [{ type: 'react', messageId: args['messageId'] as string,
      emoji: args['emoji'] as ReactionEmoji, active: args['active'] as boolean, participantId }] }) : planWrite(name, args, board, store)).catch(error => {
      // A planner may need an existing object to construct the structural commands.
      const key = error instanceof WriteError && error.code === 'not_found' ? (error.details?.['ids'] as string[] | undefined)?.[0] : undefined;
      const removedAt = key && Object.hasOwn(board.tombstones, key) ? board.tombstones[key] ?? 0 : 0;
      if (!key || removedAt <= basedOn) throw error;
      const conflict: AgentConflict = { id: key, field: 'object', basedOn, changedAt: removedAt,
        current: null, proposed: argumentsForReceipt, reason: 'removed' };
      return { commands: [], conflicts: [conflict], result: undefined };
    });
    if (name === 'apply_changes') refuseLinkCommands(board, plan.commands);
    const planningConflicts = 'conflicts' in plan ? plan.conflicts : [];
    for (const command of plan.commands) {
      if (command.type === 'create' && isNewObject(command.object)) command.object = fitAgentText(command.object);
    }
    if (!plan.commands.length && !planningConflicts.length) invalid('arguments', 'Send at least one change.');
    if (plan.commands.length > writeLimit) throw new WriteError(413, 'too_large', 'Too many changes in the call.', { limit: writeLimit });
    const { commands, conflicts } = partitionChanges(board, basedOn, plan.commands, name);
    conflicts.push(...planningConflicts);
    const result = {
      revision: board.revision + 1,
      ...(commands.length ? plan.result : {}),
      ...(conflicts.length ? { outcome: commands.length ? 'partial' : 'conflicted', conflicts } : {}),
    };
    return {
      result, agentChange: { basedOn, ...(conflicts.length ? { conflicts } : {}), agentReceipt: { fingerprint, result } },
      profile: profileFor(board), request: { id: requestId, taskId, commands },
    };
  });
}

async function planWrite(name: Exclude<ToolName, 'react'>, args: Record<string, unknown>, board: Board, store: ProjectStore): Promise<WritePlan> {
  switch (name) {
    case 'apply_changes': return { commands: args['commands'] as Command[] };
    case 'update_objects': return updateObjects(board, args as unknown as UpdateInput);
    case 'attach_asset': return attachAsset(store, board, args);
    case 'edit_document': return editDocument(store, board, args);
    case 'add_objects': {
      const plan = createObjects(board, args['objects'] as ObjectInput[], (args['connectors'] ?? []) as EdgeInput[]);
      const arrows = ((args['arrows'] ?? []) as ArrowInput[]).map(annotationArrow);
      return { commands: [...plan.commands, ...arrows.map((object): Command => ({ type: 'create', object }))],
        result: { ...plan.result, ...(arrows.length ? { arrows: arrows.map(item => item.id) } : {}) } };
    }
    case 'create_diagram': return createDiagram(board, args as unknown as DiagramInput);
  }
}

type ArrowInput = { from: { x: number; y: number }; to: { x: number; y: number }; name?: string; stroke?: string };

/** Reuse the editable pen object. Duplicate corner samples keep the pen renderer's smoothing exactly on the arrow tip. */
function annotationArrow({ from, to, name, stroke = '#16171a' }: ArrowInput, index: number): NewObject {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  const at = `arguments/arrows/${index}`;
  if (!length) invalid(at, 'An arrow needs different from and to points.');
  const head = Math.min(14, length / 3), ux = dx / length, uy = dy / length;
  const left = { x: to.x - head * ux - head * uy / 2, y: to.y - head * uy + head * ux / 2 };
  const right = { x: to.x - head * ux + head * uy / 2, y: to.y - head * uy - head * ux / 2 };
  const points = [from, to, to, left, left, to, to, right];
  const x = Math.min(...points.map(p => p.x)) - 2, y = Math.min(...points.map(p => p.y)) - 2;
  const width = Math.max(64, Math.max(...points.map(p => p.x)) - x + 2);
  const height = Math.max(48, Math.max(...points.map(p => p.y)) - y + 2);
  if (width > OBJECT_SIZE_LIMITS.width.max || height > OBJECT_SIZE_LIMITS.height.max || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) {
    invalid(at, 'The arrow must fit within an 8192 by 8192 board area and the board coordinate limits.');
  }
  return { ...createObject(randomUUID(), 'stroke', { x, y, width, height, ...(name === undefined ? {} : { name }),
    style: { fill: 'transparent', stroke, strokeWidth: 3 } }),
    content: { text: '', points: points.map(p => [(p.x - x) / width, (p.y - y) / height]) } };
}

/** Raw commands cannot make or change a link's preview, which FRAMES writes: `add_objects` makes a card and `update_objects` retitles it. */
function refuseLinkCommands(board: Board, commands: Command[]) {
  for (const [index, command] of commands.entries()) {
    const at = 'arguments/commands/' + index;
    if (command.type === 'create' && (command.object as { type?: unknown } | undefined)?.type === 'link') invalid(at, 'create link cards with add_objects');
    if (command.type === 'set' && command.field === 'text' && typeof command.value === 'string' && command.value.length > MAX_LINK_TITLE_LENGTH &&
        board.objects.some(item => item.id === command.objectId && item.type === 'link')) invalid(at, `a link title is at most ${MAX_LINK_TITLE_LENGTH} characters`);
    if (command.type === 'set' && (command.field === 'url' || command.field === 'preview')) invalid(at, 'a link\'s address and preview are set by FRAMES; change its title with update_objects');
  }
}

function partitionChanges(board: Board, basedOn: number, commands: Command[], tool: ToolName) {
  const objects = new Map(board.objects.map(item => [item.id, item]));
  const connectors = new Map(board.connections.map(item => [item.id, item]));
  const created = new Set(commands.flatMap(command => command.type === 'create' ? [command.object?.id] : []));
  const removed = new Set(commands.flatMap(command => command.type === 'delete' ? [command.objectId] : command.type === 'disconnect' ? [command.connectionId] : []));
  const reparented = new Set(commands.flatMap(command => command.type === 'set' && command.field === 'parent' ? [command.objectId] : []));
  const conflicts: AgentConflict[] = [];
  const blocked = new Set<string>();
  function group(command: Command) {
    // Keep document source and image maps, and structure and its dependent commands, together.
    if (tool === 'attach_asset' || tool === 'edit_document') return 'attachment';
    if (command.type === 'set' && !removed.has(command.objectId) && command.field !== 'parent' &&
        !(command.field === 'geometry' && reparented.has(command.objectId))) return JSON.stringify([command.objectId, command.field]);
    if (command.type === 'set-connection' && !removed.has(command.connectionId) && command.field !== 'ends') return JSON.stringify([command.connectionId, command.field]);
    return 'structure';
  }
  const byGroup = new Map<string, number>();
  for (const command of commands) {
    const key = group(command);
    byGroup.set(key, (byGroup.get(key) ?? 0) + 1);
  }
  function add(id: string, field: string, changedAt: number, current: unknown, proposed: unknown,
    reason: AgentConflict['reason'], expected?: number) {
    conflicts.push({ id, field, basedOn, changedAt, current: current ?? null, proposed, reason,
      ...(tool === 'apply_changes' && expected !== undefined ? { expected } : {}) });
  }
  function checkTarget<T extends BoardObject | Connection>(target: T | undefined, id: string, field: string,
    command: { expected: number; incarnation: number }, proposed: unknown, value: (item: T) => [number, unknown]) {
    if (typeof id !== 'string' || !idPattern.test(id) || !Number.isSafeInteger(command.expected) || command.expected < 0 ||
        !Number.isSafeInteger(command.incarnation) || command.incarnation < 0) invalid(at, 'Send a target ID, expected revision and incarnation.');
    if (!target) {
      const removedAt = Object.hasOwn(board.tombstones, id) ? board.tombstones[id] ?? 0 : 0;
      if (removedAt <= basedOn && removedAt <= command.expected) missing(board, id);
      add(id, field, removedAt, null, proposed, 'removed', command.expected);
      return;
    }
    const [changedAt, current] = value(target);
    if (command.incarnation !== target.incarnation || target.incarnation > basedOn) {
      add(id, field, target.incarnation, current, proposed, 'incarnation', command.incarnation);
    } else if (command.expected !== changedAt || changedAt > basedOn) {
      add(id, field, changedAt, current, proposed, 'changed', command.expected);
    }
  }
  function checkReferences(references: unknown[], id: string, field: string, current: unknown, proposed: unknown) {
    for (const reference of references) {
      if (typeof reference !== 'string' || created.has(reference)) continue;
      const target = objects.get(reference);
      const removedAt = Object.hasOwn(board.tombstones, reference) ? board.tombstones[reference] ?? 0 : 0;
      const changedAt = target ? target.incarnation : removedAt;
      if (changedAt <= basedOn) continue;
      if (typeof id !== 'string' || !idPattern.test(id)) invalid(at, 'Send a valid target ID.');
      add(id, field, changedAt, current, proposed, target ? 'incarnation' : 'removed');
      return;
    }
  }
  let at = 'arguments/commands';
  for (const [index, command] of commands.entries()) {
    at = 'arguments/commands/' + index;
    const previous = conflicts.length;
    const key = group(command);
    // Known gap (GR-08): only the commands an agent can write are checked; the other Command types are deliberately not listed.
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check
    switch (command.type) {
      case 'set':
        if (!OBJECT_FIELDS.includes(command.field) || command.value === undefined) invalid(at, 'Send a supported object field and value.');
        checkTarget(objects.get(command.objectId), command.objectId, command.field, command, command.value,
          item => [versionOf(item, command.field), valueAt(item, command.field)]);
        if (command.field === 'parent' && conflicts.length === previous) {
          checkReferences([command.value], command.objectId, 'parent', objects.get(command.objectId)?.parent, command.value);
        }
        break;
      case 'delete':
        checkTarget(objects.get(command.objectId), command.objectId, 'object', command, null, item => [item.revision, item]);
        break;
      case 'set-connection': {
        if (!CONNECTION_FIELDS.includes(command.field) || command.value === undefined) invalid(at, 'Send a supported connector field and value.');
        checkTarget(connectors.get(command.connectionId), command.connectionId, command.field, command, command.value,
          item => [item.versions[command.field], item[command.field]]);
        if (command.field === 'ends' && conflicts.length === previous) {
          const ends = command.value as Partial<Connection['ends']> | null;
          checkReferences([ends?.source?.objectId, ends?.target?.objectId], command.connectionId, 'ends',
            connectors.get(command.connectionId)?.ends, command.value);
        }
        break;
      }
      case 'disconnect':
        checkTarget(connectors.get(command.connectionId), command.connectionId, 'connector', command, null, item => [item.revision, item]);
        break;
      case 'order':
        if (!Array.isArray(command.order) || !Number.isSafeInteger(command.expected) || command.expected < 0) invalid(at, 'Send an order and its expected revision.');
        if (command.expected !== board.orderRevision || board.orderRevision > basedOn) {
          add(board.id, 'order', board.orderRevision, board.order, command.order, 'changed', command.expected);
        }
        break;
      case 'create':
        if (command.object) checkReferences([command.object.parent], command.object.id, 'object', null, command.object);
        break;
      case 'connect':
        if (command.connection) {
          checkReferences([command.connection.ends?.source?.objectId, command.connection.ends?.target?.objectId],
            command.connection.id, 'connector', null, command.connection);
        }
        break;
    }
    if (conflicts.length > previous) {
      blocked.add(key);
      if (byGroup.get(key)! > 1) {
        for (const conflict of conflicts.slice(previous)) conflict.requiresBatch = true;
      }
    }
  }
  return { commands: commands.filter(command => !blocked.has(group(command))), conflicts };
}

function facing(from: Geometry, to: Geometry): [Handle, Handle] {
  const dx = to.x + to.width / 2 - from.x - from.width / 2;
  const dy = to.y + to.height / 2 - from.y - from.height / 2;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

function createObjects(board: Board, inputs: ObjectInput[], edges: EdgeInput[], section?: NewObject, list: 'objects' | 'nodes' = 'objects'): WritePlan {
  const refs = new Map<string, string>();
  const added = inputs.map((item, index) => {
    const type = item.type ?? 'shape';
    if (item.shape && type !== 'shape') invalid('arguments/' + list + '/' + index + '/shape', 'Only shapes have an outline.');
    const where = 'arguments/' + list + '/' + index;
    if (item.url !== undefined && type !== 'link') invalid(where + '/url', 'only a link has an address');
    const made = createObject(randomUUID(), type, item);
    if (type === 'link') {
      if (item.url === undefined) invalid(where + '/url', 'send the web address of the link');
      if (!isLinkAddress(item.url)) invalid(where + '/url', 'send a web address that starts with http:// or https://');
      if ((item.text?.length ?? 0) > MAX_LINK_TITLE_LENGTH) invalid(where + '/text', `a link title is at most ${MAX_LINK_TITLE_LENGTH} characters`);
      made.content = unfetchedLinkContent(item.url, item.text);
    }
    const object = fitAgentText(made);
    if (item.ref) {
      if (refs.has(item.ref)) invalid('arguments/' + list + '/' + index + '/ref', 'Refs must be unique within a call.');
      refs.set(item.ref, object.id);
    }
    return object;
  });
  const pool = new Map([...board.objects, ...(section ? [section] : []), ...added].map(item => [item.id, item]));
  function resolve(key: string) {
    const item = pool.get(refs.get(key) ?? key);
    if (!item) missing(board, key);
    return item.id;
  }
  for (const [index, item] of added.entries()) {
    const parent = item.parent;
    if (section && parent && !refs.has(parent)) {
      invalid('arguments/nodes/' + index + '/parent', 'A node in a new diagram section must use another node ref as its parent.');
    }
    item.parent = parent ? resolve(parent) : section?.id ?? null;
  }
  // Use the final hierarchy for connector directions, including nodes created in this call.
  function box(key: string): Geometry {
    const item = pool.get(key)!;
    let { x, y } = item.geometry;
    const visited = new Set([key]);
    for (let parent = item.parent as string | null; parent; parent = pool.get(parent)?.parent as string | null) {
      if (visited.has(parent)) throw new WriteError(422, 'invalid_change', 'A container cannot contain itself.', { id: parent });
      visited.add(parent);
      const container = pool.get(parent)!;
      x += container.geometry.x; y += container.geometry.y;
    }
    return { ...item.geometry, x, y };
  }
  if (section) {
    const { x, y } = section.geometry;
    const boxes = added.map(item => box(item.id));
    const left = Math.min(x, ...boxes.map(box => box.x - 32));
    const top = Math.min(y, ...boxes.map(box => box.y - 32));
    const right = Math.max(...boxes.map(box => box.x + box.width + 32));
    const bottom = Math.max(...boxes.map(box => box.y + box.height + 32));
    section.geometry = { ...section.geometry, x: left, y: top, width: Math.max(objectSize('section').width, right - left), height: Math.max(objectSize('section').height, bottom - top) };
    for (const item of added) if (item.parent === section.id) {
      item.geometry.x += x - left;
      item.geometry.y += y - top;
    }
  }
  const connectors = edges.map(edge => {
    const source = resolve(edge.from!), target = resolve(edge.to!);
    const [fromSide, toSide] = facing(box(source), box(target));
    return {
      id: randomUUID(), label: edge.label ?? '', style: { ...CONNECTOR_STYLE, arrow: edge.arrow ?? CONNECTOR_STYLE.arrow },
      ends: { source: { objectId: source, handle: edge.fromSide ?? fromSide }, target: { objectId: target, handle: edge.toSide ?? toSide } },
    };
  });
  return {
    commands: [
      ...[...(section ? [section] : []), ...added].map((object): Command => ({ type: 'create', object })),
      ...connectors.map((connection): Command => ({ type: 'connect', connection })),
    ],
    result: { created: refs.size ? Object.fromEntries(refs) : added.map(item => item.id), connectors: connectors.map(edge => edge.id), ...(section ? { section: section.id } : {}) },
  };
}

type DiagramInput = { nodes: (ObjectInput & { ref: string })[]; edges?: EdgeInput[]; section?: string; at?: { x: number; y: number }; direction?: 'right' | 'down' };
function createDiagram(board: Board, { nodes, edges = [], section, at = nextPosition(board), direction }: DiagramInput): WritePlan {
  nodes = nodes.map(node => {
    if (node.type !== 'text') return node;
    const { width, height } = fitAgentText(createObject(node.ref, 'text', node)).geometry;
    return { ...node, width, height };
  });
  const down = direction === 'down', padding = section === undefined ? 0 : 32;
  type LayoutNode = { input: DiagramInput['nodes'][number]; size: ReturnType<typeof objectSize>; outgoing: LayoutNode[]; incoming: number; depth: number };
  const layout: LayoutNode[] = nodes.map(input => ({ input, size: objectSize(input.type ?? 'shape', input), outgoing: [], incoming: 0, depth: 0 }));
  const byRef = new Map(layout.map(node => [node.input.ref, node]));
  for (const edge of edges) {
    const from = edge.from === undefined ? undefined : byRef.get(edge.from);
    const to = edge.to === undefined ? undefined : byRef.get(edge.to);
    if (!from || !to || from === to) continue;
    from.outgoing.push(to); to.incoming++;
  }
  // Break cycles in input order while keeping the layer constraint for forward edges.
  const queue = layout.filter(node => node.incoming === 0), visited = new Set<LayoutNode>();
  for (let remaining = layout.length; remaining > 0; remaining--) {
    const source = queue.shift() ?? layout.find(node => !visited.has(node));
    if (!source) throw new Error('The diagram layout has no unvisited node.');
    visited.add(source);
    for (const target of source.outgoing) {
      if (visited.has(target)) continue;
      target.depth = Math.max(target.depth, source.depth + 1);
      if (--target.incoming === 0) queue.push(target);
    }
  }
  const span: number[] = [], offsets: number[] = [], lanes: number[] = [];
  for (const { depth, size } of layout) span[depth] = Math.max(span[depth] ?? 0, down ? size.height : size.width);
  for (let i = 0, offset = padding; i < span.length; i++) {
    offsets[i] = offset;
    offset += (span[i] ?? 0) + 72;
  }
  const positioned = layout.map(({ input: node, depth, size }) => {
    const lane = lanes[depth] ?? padding;
    lanes[depth] = lane + (down ? size.width : size.height) + 48;
    const offset = offsets.at(depth);
    if (offset === undefined) throw new Error(`The diagram layout is missing layer ${depth}.`);
    const x = node.x ?? (down ? lane : offset);
    const y = node.y ?? (down ? offset : lane);
    // Positions under an explicit parent use that parent's coordinate system.
    return { ...node, x: section === undefined && !node.parent ? at.x + x : x, y: section === undefined && !node.parent ? at.y + y : y };
  });
  const frame = section === undefined ? undefined : createObject(randomUUID(), 'section', { ...at, text: section });
  const plan = createObjects(board, positioned, edges, frame, 'nodes');
  return { ...plan, result: { ...plan.result,
    next: 'Before finishing, call view_object on any created node or the section to see the whole diagram. Fix cramped boxes, crossing connectors, clipped labels and clashing colours with update_objects, then view_object again. '
      + 'Colour nodes by role: start and end mint #d9f8e5, decisions amber #fff0c4, steps lilac #ebe4ff.' } };
}

type UpdateInput = { basedOn: number; objects: (ObjectInput & { id: string })[]; connectors?: (EdgeInput & { id: string })[]; remove?: string[] };
function updateObjects(board: Board, { basedOn, objects, connectors = [], remove = [] }: UpdateInput): WritePlan {
  const commands: Command[] = [];
  const removed = new Set(remove);
  const objectById = new Map(board.objects.map(item => [item.id, item]));
  const connectionById = new Map(board.connections.map(item => [item.id, item]));
  const updatedEnds = new Map<string, Connection['ends']>();
  const removedSinceRead = (id: string) => Object.hasOwn(board.tombstones, id) && (board.tombstones[id] ?? 0) > basedOn;
  for (const [index, { id, type, name, text, shape, style, parent, ...geometry }] of objects.entries()) {
    const item = objectById.get(id);
    if (removed.has(id)) invalid('arguments/objects/' + index + '/id', 'An object cannot be updated and removed in one call.');
    if (!item && !removedSinceRead(id)) missing(board, id);
    if (item?.type === 'link' && (text?.length ?? 0) > MAX_LINK_TITLE_LENGTH) invalid('arguments/objects/' + index + '/text', `a link title is at most ${MAX_LINK_TITLE_LENGTH} characters`);
    if (item && type !== undefined && type !== item.type) invalid('arguments/objects/' + index + '/type', 'An existing object keeps its type.');
    if (parent && !objectById.has(parent) && !removedSinceRead(parent)) missing(board, parent);
    for (const [field, value] of Object.entries({ name, text, shape, style, parent, geometry: Object.keys(geometry).length ? geometry : undefined })) {
      if (value !== undefined) commands.push({ type: 'set', objectId: id, field: field as Field, value, expected: item ? versionOf(item, field as Field) : basedOn, incarnation: item?.incarnation ?? 0 });
    }
  }
  for (const [index, { id, label, stroke, arrow, from, to, fromSide, toSide }] of connectors.entries()) {
    const item = connectionById.get(id);
    if (!item && !removedSinceRead(id)) missing(board, id);
    if (removed.has(id)) invalid('arguments/connectors/' + index + '/id', 'A connector cannot be updated and removed in one call.');
    const ends: {
      source?: { objectId: string | undefined; handle: Handle | undefined; [key: string]: unknown };
      target?: { objectId: string | undefined; handle: Handle | undefined; [key: string]: unknown };
    } = {};
    if (from !== undefined || fromSide !== undefined) ends.source = { ...item?.ends.source, objectId: from ?? item?.ends.source.objectId, handle: fromSide ?? item?.ends.source.handle };
    if (to !== undefined || toSide !== undefined) ends.target = { ...item?.ends.target, objectId: to ?? item?.ends.target.objectId, handle: toSide ?? item?.ends.target.handle };
    for (const endpoint of [ends.source, ends.target]) if (endpoint?.objectId && !objectById.has(endpoint.objectId) && !removedSinceRead(endpoint.objectId)) missing(board, endpoint.objectId);
    if (item) updatedEnds.set(id, {
      source: { ...item.ends.source, objectId: from ?? item.ends.source.objectId, handle: fromSide ?? item.ends.source.handle },
      target: { ...item.ends.target, objectId: to ?? item.ends.target.objectId, handle: toSide ?? item.ends.target.handle },
    });
    const style = { ...(stroke === undefined ? {} : { stroke }), ...(arrow === undefined ? {} : { arrow }) };
    for (const field of ['label', 'style', 'ends'] as const) {
      const value = { label, style, ends }[field];
      if (value !== undefined && (typeof value === 'string' || Object.keys(value).length)) {
        commands.push({ type: 'set-connection', connectionId: id, field, value, expected: item?.versions[field] ?? basedOn, incarnation: item?.incarnation ?? 0 });
      }
    }
  }
  for (const key of removed) if (!objectById.has(key) && !connectionById.has(key)) {
    if (!removedSinceRead(key)) missing(board, key);
    commands.push({ type: 'delete', objectId: key, expected: basedOn, incarnation: 0 });
  }
  for (const item of board.connections) {
    const ends = updatedEnds.get(item.id) ?? item.ends;
    if ([item.id, ends.source.objectId, ends.target.objectId].some(id => removed.has(id))) {
      commands.push({ type: 'disconnect', connectionId: item.id, expected: item.revision, incarnation: item.incarnation });
    }
  }
  for (const key of removed) {
    const item = objectById.get(key);
    if (item) commands.push({ type: 'delete', objectId: key, expected: item.revision, incarnation: item.incarnation });
  }
  return { commands };
}
