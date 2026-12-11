import { BoardError, canvasGeometry, type Board, type Command, type Geometry, type ObjectStyle, type ObjectType, type ShapeKind } from '../domain/board.ts';

export const writeLimit = 500;

type Placement = Partial<Pick<Geometry, 'x' | 'y' | 'width' | 'height'>> & { parent?: string | null };
export type ObjectInput = Placement & { ref?: string; name?: string; type?: ObjectType; text?: string; shape?: ShapeKind; rotation?: number; style?: Partial<ObjectStyle> };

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

export function nextPosition(board: Board) {
  let right = -Infinity;
  for (const item of board.objects) {
    const box = canvasGeometry(board, item.id);
    right = Math.max(right, box.x + box.width);
  }
  return { x: Math.max(40, right + 80), y: 40 };
}
