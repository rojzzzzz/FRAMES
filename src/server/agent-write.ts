import { createHash, randomUUID } from 'node:crypto';
import { BoardError, CONNECTION_FIELDS, OBJECT_FIELDS, SHAPE_KINDS, OBJECT_SIZE_LIMITS, TEXT_STYLES, TEXT_ALIGNMENTS, STROKE_PATTERNS, canvasGeometry, valueAt, versionOf, type Actor, type Board, type BoardObject, type Command, type Connection, type Field, type Geometry, type Handle, type NewObject, type ObjectStyle, type ShapeKind } from '../domain/board.ts';
import { OBJECT_DEFAULTS } from '../domain/object-defaults.ts';
import { attachAsset } from './agent-asset.ts';
import type { ProjectStore } from './store.ts';

export const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
export const writeLimit = 500;
export const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const commandTypes = ['create', 'set', 'delete', 'order', 'connect', 'set-connection', 'disconnect'];

type Schema = {
  type?: string; anyOf?: Schema[]; enum?: readonly unknown[]; properties?: Record<string, Schema>; required?: string[];
  additionalProperties?: boolean; items?: Schema; minItems?: number; maxItems?: number;
  minimum?: number; maximum?: number; maxLength?: number; pattern?: string;
};
const object = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: 'object', properties, required, additionalProperties: false });
const array = (items: Schema, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems: writeLimit });
const string = (maxLength: number): Schema => ({ type: 'string', maxLength });
const choice = (values: readonly unknown[]): Schema => ({ enum: values });
const integer = (minimum: number, maximum?: number): Schema => ({ type: 'integer', minimum, ...(maximum === undefined ? {} : { maximum }) });
const id = { type: 'string', pattern: idPattern.source };
const number = { type: 'number' };
const size = ({ min, max }: { min: number; max: number }): Schema => ({ ...number, minimum: min, maximum: max });
const placement = { x: number, y: number, width: size(OBJECT_SIZE_LIMITS.width), height: size(OBJECT_SIZE_LIMITS.height), parent: { anyOf: [id, choice([null])] } };
const style = object({
  fill: string(100), stroke: string(100), color: string(100), textStyle: choice(TEXT_STYLES), textAlign: choice(TEXT_ALIGNMENTS),
  textSize: integer(8, 96), textOpacity: integer(0, 100), strokePattern: choice(STROKE_PATTERNS), strokeWidth: integer(1, 32), fillTransparency: integer(0, 100),
});
const types = ['note', 'text', 'shape', 'sticker', 'section', 'group'];
const fields = { type: choice(types), text: string(200_000), shape: choice(SHAPE_KINDS), rotation: number, style, ...placement };
const sides: Handle[] = ['top', 'right', 'bottom', 'left'];
const edgeFields = { from: id, to: id, label: string(1000), arrow: choice(['none', 'end', 'both']), fromSide: choice(sides), toSide: choice(sides) };
const edge = object(edgeFields, ['from', 'to']);
const tool = (description: string, properties: Record<string, Schema>, required: string[] = []) =>
  ({ description, inputSchema: object({ basedOn: integer(0), taskId: id, ...properties }, ['basedOn', ...required]) });

export const writeTools = {
  create_diagram: tool('Create a diagram with connected nodes and optional section in one change.', {
    nodes: array(object({ ref: id, ...fields }, ['ref']), 1), edges: array(edge), section: string(200_000),
    at: object({ x: number, y: number }, ['x', 'y']), direction: choice(['right', 'down']),
  }, ['nodes']),
  add_objects: tool('Add positioned board objects and connectors in one change.', {
    objects: array(object({ ref: id, ...fields }, ['type', 'x', 'y'])), connectors: array(edge),
  }, ['objects']),
  update_objects: tool('Edit or remove existing objects and connectors in one change.', {
    objects: array(object({ id, ...fields }, ['id'])), connectors: array(object({ id, ...edgeFields, stroke: string(100) }, ['id'])), remove: array(id),
  }, ['objects']),
  attach_asset: tool('Attach an image, Markdown or HTML file from the project, or supply inline Markdown or HTML.', {
    path: string(32_767), name: string(255), text: string(1_000_000), objectId: id, ...placement,
  }),
  apply_changes: tool('Apply raw board commands with their expected revisions in one change.', {
    commands: array({ type: 'object', properties: { type: choice(commandTypes) }, required: ['type'] }, 1),
  }, ['commands']),
};

type ToolName = keyof typeof writeTools;
type Placement = Partial<Pick<Geometry, 'x' | 'y' | 'width' | 'height'>> & { parent?: string | null };
type ObjectInput = Placement & { ref?: string; type?: string; text?: string; shape?: ShapeKind; rotation?: number; style?: Partial<ObjectStyle> };
type EdgeInput = { from?: string; to?: string; label?: string; arrow?: Connection['style']['arrow']; fromSide?: Handle; toSide?: Handle; stroke?: string };
export type WritePlan = { commands: Command[]; result?: Record<string, unknown> };
type Conflict = { id: string; field: string; basedOn: number; changedAt: number; current: unknown };

export class WriteError extends BoardError {
  constructor(status: number, readonly code: string, message: string, readonly details?: Record<string, unknown>) { super(message, status); }
}

export function invalid(path: string, message = 'Check the tool schema for this argument.'): never {
  throw new WriteError(400, 'invalid_arguments', message, { path });
}

function validate(schema: Schema, value: unknown, path: string) {
  if (schema.anyOf) {
    for (const alternative of schema.anyOf) {
      try { validate(alternative, value, path); return; } catch (error) { if (!(error instanceof WriteError)) throw error; }
    }
    invalid(path);
  }
  if (schema.enum && schema.enum.includes(value)) return;
  if (schema.enum && !schema.type) invalid(path);
  if (schema.type === 'object') {
    if (!record(value)) invalid(path);
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) invalid(path + '/' + key);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, key)) validate(schema.properties[key], item, path + '/' + key);
      else if (schema.additionalProperties === false) invalid(path + '/' + key);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems ?? 0)) invalid(path);
    if (value.length > schema.maxItems!) throw new WriteError(413, 'too_large', 'Too many items in the call.', { limit: schema.maxItems });
    value.forEach((item, i) => validate(schema.items!, item, path + '/' + i));
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isSafeInteger(value)) ||
        value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) invalid(path);
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || (schema.pattern && !new RegExp(schema.pattern).test(value))) invalid(path);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      throw new WriteError(413, 'too_large', 'Text exceeds the tool limit.', { limit: schema.maxLength, path });
    }
  }
}

const stableJson = (value: unknown) => JSON.stringify(value, (_, item: unknown) =>
  record(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

export async function writeAgentTool(store: ProjectStore, participantId: string, profileFor: (board: Board) => Pick<Actor, 'name' | 'kind'>,
  requestId: string, toolName: unknown, input: unknown, task: unknown) {
  if (typeof toolName !== 'string' || !Object.hasOwn(writeTools, toolName)) {
    throw new WriteError(404, 'unknown_tool', 'There is no tool called ' + JSON.stringify(toolName) + '.');
  }
  const name = toolName as ToolName;
  validate(writeTools[name].inputSchema, input, 'arguments');
  const args = input as Record<string, unknown>;
  const taskId = task ?? args.taskId;
  if (taskId !== undefined && (typeof taskId !== 'string' || !idPattern.test(taskId))) invalid('taskId');
  const fingerprint = createHash('sha256').update(stableJson([name, taskId, Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'taskId'))])).digest('hex');

  return store.changeAgent(participantId, async board => {
    const earlier = board.history.find(entry => entry.id === requestId);
    if (earlier) {
      if (earlier.actorId !== participantId || (earlier.agentReceipt ? earlier.agentReceipt.fingerprint !== fingerprint : name !== 'apply_changes')) {
        throw new WriteError(409, 'request_conflict', 'This requestId was already used for another change. Send a new one.');
      }
      return { result: earlier.agentReceipt?.result ?? { revision: earlier.revision } };
    }
    const basedOn = args.basedOn as number;
    if (basedOn > board.revision) invalid('basedOn', 'basedOn is newer than the board.');
    const plan = await planWrite(name, args, board, store);
    if (!plan.commands.length) invalid('arguments', 'Send at least one change.');
    if (plan.commands.length > writeLimit) throw new WriteError(413, 'too_large', 'Too many changes in the call.', { limit: writeLimit });
    checkRevision(board, basedOn, plan.commands);
    const result = { revision: board.revision + 1, ...plan.result };
    return {
      result, receipt: { fingerprint, result }, profile: profileFor(board),
      request: { id: requestId, taskId, commands: plan.commands },
    };
  });
}

async function planWrite(name: ToolName, args: Record<string, unknown>, board: Board, store: ProjectStore): Promise<WritePlan> {
  switch (name) {
    case 'apply_changes': return { commands: args.commands as Command[] };
    case 'update_objects': return updateObjects(board, args as unknown as UpdateInput);
    case 'attach_asset': return attachAsset(store, board, args);
    case 'add_objects': return createObjects(board, args.objects as ObjectInput[], (args.connectors ?? []) as EdgeInput[]);
    case 'create_diagram': return createDiagram(board, args as unknown as DiagramInput);
  }
}

export function missing(board: Board, key: string): never {
  throw new WriteError(404, 'not_found', 'No board item or ref named ' + key + '.', {
    ids: [key], removedAt: Object.hasOwn(board.tombstones, key) ? { [key]: board.tombstones[key] } : {},
  });
}

function checkRevision(board: Board, basedOn: number, commands: Command[]) {
  const conflicts = new Map<string, Conflict>();
  function check(id: string, field: string, changedAt: number, current: unknown, expected = changedAt) {
    if (expected !== changedAt || changedAt > basedOn) {
      conflicts.set(id + ':' + field, { id, field, basedOn, changedAt, current });
    }
  }
  for (const command of commands) {
    switch (command.type) {
      case 'set':
      case 'delete': {
        const item = board.objects.find(object => object.id === command.objectId);
        if (!item) missing(board, command.objectId);
        if (command.type === 'delete') check(item.id, 'object', item.revision, item, command.expected);
        else if (OBJECT_FIELDS.includes(command.field)) check(item.id, command.field, versionOf(item, command.field), valueAt(item, command.field), command.expected);
        check(item.id, 'incarnation', item.incarnation, item.incarnation, command.incarnation);
        break;
      }
      case 'set-connection':
      case 'disconnect': {
        const item = board.connections.find(connection => connection.id === command.connectionId);
        if (!item) missing(board, command.connectionId);
        if (command.type === 'disconnect') check(item.id, 'connector', item.revision, item, command.expected);
        else if (CONNECTION_FIELDS.includes(command.field)) check(item.id, command.field, item.versions[command.field], item[command.field], command.expected);
        check(item.id, 'incarnation', item.incarnation, item.incarnation, command.incarnation);
        break;
      }
      case 'order': check(board.id, 'order', board.orderRevision, board.order, command.expected); break;
    }
  }
  if (conflicts.size) throw new WriteError(409, 'stale', 'The board has newer changes. Read it again before retrying.', { conflicts: [...conflicts.values()] });
}

const measure = (input: ObjectInput) => ({
  width: input.width ?? (input.type === 'section' ? 640 : input.shape === 'circle' || input.shape === 'rounded' ? 180 : 240),
  height: input.height ?? (input.type === 'section' ? 420 : 180),
});
export function nextPosition(board: Board) {
  return { x: board.objects.length ? Math.max(...board.objects.map(item => {
    const box = canvasGeometry(board, item.id);
    return box.x + box.width;
  })) + 80 : 40, y: 40 };
}
export function newObject(type: string, placement: Placement, itemId = randomUUID()): NewObject {
  const { x = 0, y = 0, parent = null } = placement;
  const defaults = OBJECT_DEFAULTS[type];
  return { id: itemId, type, content: { text: defaults.text }, geometry: { x, y, ...measure({ ...placement, type }), rotation: 0 }, parent, style: { ...defaults.style } };
}

function facing(from: Geometry, to: Geometry): [Handle, Handle] {
  const dx = to.x + to.width / 2 - from.x - from.width / 2;
  const dy = to.y + to.height / 2 - from.y - from.height / 2;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

function createObjects(board: Board, inputs: ObjectInput[], edges: EdgeInput[], section?: NewObject): WritePlan {
  const refs = new Map<string, string>();
  const added = inputs.map((item, index): NewObject => {
    const type = item.type ?? 'shape';
    if (item.shape && type !== 'shape') invalid('objects/' + index + '/shape', 'Only shapes have an outline.');
    const defaults = newObject(type, item);
    if (item.ref) {
      if (refs.has(item.ref)) invalid('ref', 'Refs must be unique within a call.');
      refs.set(item.ref, defaults.id);
    }
    return {
      ...defaults, geometry: { ...defaults.geometry, ...measure(item), rotation: item.rotation ?? 0 },
      content: { text: item.text ?? defaults.content.text, ...(type === 'shape' ? { shape: item.shape ?? 'rectangle' } : {}) },
      style: { ...defaults.style, ...item.style },
    };
  });
  const pool = new Map([...board.objects, ...(section ? [section] : []), ...added].map(item => [item.id, item]));
  function resolve(key: string) {
    const item = pool.get(refs.get(key) ?? key);
    if (!item) missing(board, key);
    return item.id;
  }
  for (const [index, item] of added.entries()) {
    const parent = inputs[index].parent;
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
  const connectors = edges.map(edge => {
    const source = resolve(edge.from!), target = resolve(edge.to!);
    const [fromSide, toSide] = facing(box(source), box(target));
    return {
      id: randomUUID(), label: edge.label ?? '', style: { stroke: '#4f6357', arrow: edge.arrow ?? 'end' },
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
  const down = direction === 'down', padding = section === undefined ? 0 : 32;
  const indices = new Map(nodes.map((node, i) => [node.ref, i]));
  const outgoing = nodes.map(() => [] as number[]), incoming = nodes.map(() => 0), depths = nodes.map(() => 0);
  for (const edge of edges) {
    const from = indices.get(edge.from!), to = indices.get(edge.to!);
    if (from === undefined || to === undefined || from === to) continue;
    outgoing[from].push(to); incoming[to]++;
  }
  // Break cycles in input order while keeping the layer constraint for forward edges.
  const queue = incoming.flatMap((count, i) => count === 0 ? [i] : []), visited = new Set<number>();
  for (let i = 0; i < nodes.length; i++) {
    if (i === queue.length) queue.push(nodes.findIndex((_, index) => !visited.has(index)));
    const source = queue[i];
    visited.add(source);
    for (const target of outgoing[source]) {
      if (visited.has(target)) continue;
      depths[target] = Math.max(depths[target], depths[source] + 1);
      if (--incoming[target] === 0) queue.push(target);
    }
  }
  const sizes = nodes.map(measure), span: number[] = [], offsets: number[] = [], lanes: number[] = [];
  for (const [i, depth] of depths.entries()) span[depth] = Math.max(span[depth] ?? 0, down ? sizes[i].height : sizes[i].width);
  for (let i = 0, offset = padding; i < span.length; i++) {
    offsets[i] = offset;
    offset += (span[i] ?? 0) + 72;
  }
  const positioned = nodes.map((node, i) => {
    const depth = depths[i], lane = lanes[depth] ?? padding;
    lanes[depth] = lane + (down ? sizes[i].width : sizes[i].height) + 48;
    const x = node.x ?? (down ? lane : offsets[depth]);
    const y = node.y ?? (down ? offsets[depth] : lane);
    // Positions under an explicit parent use that parent's coordinate system.
    return { ...node, x: section === undefined && !node.parent ? at.x + x : x, y: section === undefined && !node.parent ? at.y + y : y };
  });
  const frame = section === undefined ? undefined : newObject('section', {
    ...at,
    width: Math.max(640, ...positioned.map((node, i) => node.x + sizes[i].width + padding)),
    height: Math.max(420, ...positioned.map((node, i) => node.y + sizes[i].height + padding)),
  });
  if (frame) frame.content.text = section!;
  return createObjects(board, positioned, edges, frame);
}

type UpdateInput = { objects: (ObjectInput & { id: string })[]; connectors?: (EdgeInput & { id: string })[]; remove?: string[] };
function updateObjects(board: Board, { objects, connectors = [], remove = [] }: UpdateInput): WritePlan {
  const commands: Command[] = [];
  const removed = new Set(remove);
  const objectById = new Map(board.objects.map(item => [item.id, item]));
  const connectionById = new Map(board.connections.map(item => [item.id, item]));
  for (const { id, type, text, shape, style, parent, ...geometry } of objects) {
    const item = objectById.get(id);
    if (!item) missing(board, id);
    if (removed.has(id)) invalid('objects', 'An object cannot be updated and removed in one call.');
    if (type !== undefined && type !== item.type) invalid('type', 'An existing object keeps its type.');
    if (parent && !objectById.has(parent)) missing(board, parent);
    for (const [field, value] of Object.entries({ text, shape, style, parent, geometry: Object.keys(geometry).length ? geometry : undefined })) {
      if (value !== undefined) commands.push({ type: 'set', objectId: id, field: field as Field, value, expected: versionOf(item, field as Field), incarnation: item.incarnation });
    }
  }
  for (const { id, label, stroke, arrow, from, to, fromSide, toSide } of connectors) {
    const item = connectionById.get(id);
    if (!item) missing(board, id);
    if (removed.has(id)) invalid('connectors', 'A connector cannot be updated and removed in one call.');
    const ends: Partial<Connection['ends']> = {};
    if (from !== undefined || fromSide !== undefined) ends.source = { ...item.ends.source, objectId: from ?? item.ends.source.objectId, handle: fromSide ?? item.ends.source.handle };
    if (to !== undefined || toSide !== undefined) ends.target = { ...item.ends.target, objectId: to ?? item.ends.target.objectId, handle: toSide ?? item.ends.target.handle };
    for (const endpoint of [ends.source, ends.target]) if (endpoint && !objectById.has(endpoint.objectId)) missing(board, endpoint.objectId);
    const style = { ...(stroke === undefined ? {} : { stroke }), ...(arrow === undefined ? {} : { arrow }) };
    for (const field of ['label', 'style', 'ends'] as const) {
      const value = { label, style, ends }[field];
      if (value !== undefined && (typeof value === 'string' || Object.keys(value).length)) {
        commands.push({ type: 'set-connection', connectionId: id, field, value, expected: item.versions[field], incarnation: item.incarnation });
      }
    }
  }
  for (const key of removed) if (!objectById.has(key) && !connectionById.has(key)) missing(board, key);
  for (const item of board.connections) {
    if ([item.id, item.ends.source.objectId, item.ends.target.objectId].some(id => removed.has(id))) {
      commands.push({ type: 'disconnect', connectionId: item.id, expected: item.revision, incarnation: item.incarnation });
    }
  }
  for (const key of removed) {
    const item = objectById.get(key);
    if (item) commands.push({ type: 'delete', objectId: key, expected: item.revision, incarnation: item.incarnation });
  }
  return { commands };
}
