import { randomUUID } from 'node:crypto';
import { BoardError, canvasGeometry, type Board, type Command, type Geometry, type NewObject, type ObjectStyle, type ShapeKind } from '../domain/board.ts';
import { OBJECT_DEFAULTS } from '../domain/object-defaults.ts';

export const writeLimit = 500;

export type Placement = Partial<Pick<Geometry, 'x' | 'y' | 'width' | 'height'>> & { parent?: string | null };
export type ObjectInput = Placement & { ref?: string; name?: string; type?: string; text?: string; shape?: ShapeKind; rotation?: number; style?: Partial<ObjectStyle> };

export type WritePlan = { commands: Command[]; result?: Record<string, unknown> };

export class WriteError extends BoardError {
  constructor(status: number, readonly code: string, message: string, readonly details?: Record<string, unknown>) { super(message, status); }
}

export function invalid(path: string, message = 'Check the tool schema for this argument.'): never {
  throw new WriteError(400, 'invalid_arguments', message, { path });
}

export function missing(board: Board, key: string): never {
  throw new WriteError(404, 'not_found', 'No board item or ref named ' + key + '.', {
    ids: [key], removedAt: Object.hasOwn(board.tombstones, key) ? { [key]: board.tombstones[key] } : {},
  });
}

export const measure = (input: ObjectInput) => ({
  width: input.width ?? (input.type === 'section' ? 640 : input.shape === 'circle' || input.shape === 'rounded' ? 180 : 240),
  height: input.height ?? (input.type === 'section' ? 420 : 180),
});
export function nextPosition(board: Board) {
  let right = -Infinity;
  for (const item of board.objects) {
    const box = canvasGeometry(board, item.id);
    right = Math.max(right, box.x + box.width);
  }
  return { x: Math.max(40, right + 80), y: 40 };
}
export function newObject(type: string, input: ObjectInput): NewObject {
  const { x = 0, y = 0, parent = null, rotation = 0, shape = 'rectangle', style } = input;
  const defaults = OBJECT_DEFAULTS[type];
  return {
    id: randomUUID(), type, parent, ...(input.name !== undefined ? { name: input.name } : {}),
    content: { text: input.text ?? defaults.text, ...(type === 'shape' ? { shape } : {}) },
    geometry: { x, y, ...measure({ ...input, type }), rotation },
    style: { ...defaults.style, ...style },
  };
}
