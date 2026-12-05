import type { BoardObject, Connection, Geometry, NewObject, ObjectStyle, ShapeKind } from './board.ts';

export const OBJECT_DEFAULTS: Record<string, Pick<BoardObject, 'style'> & { text: string }> = {
  note: { text: '', style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } },
  text: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  shape: { text: '', style: { fill: '#e2eee6', stroke: '#8ba593', color: '#26382f' } },
  image: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  document: { text: '', style: { fill: '#ffffff', stroke: '#c9d2c6', color: '#26382f' } },
  sticker: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: '#26382f' } },
  group: { text: '', style: { fill: 'transparent', stroke: '#9aa79f', color: '#4f6357' } },
  section: { text: 'Section', style: { fill: '#f3f5f1', stroke: '#c9d2c6', color: '#26382f' } }
};

export type ObjectPlacement = Partial<Geometry> & { parent?: string | null; center?: { x: number; y: number } };
export type ObjectOptions = ObjectPlacement & { name?: string; text?: string; shape?: ShapeKind; style?: Partial<ObjectStyle> };

/** Shared initial geometry; explicit dimensions always win. */
export function objectSize(type: string, input: ObjectOptions = {}) {
  return { width: input.width ?? (type === 'section' ? 640 : input.shape === 'circle' || input.shape === 'rounded' ? 180 : 240),
    height: input.height ?? (type === 'section' ? 420 : 180) };
}

/** Semantic creation defaults, independent of browser state, identity and attribution. */
export function createObject(id: string, type: string, input: ObjectOptions = {}): NewObject {
  const defaults = OBJECT_DEFAULTS[type] ?? OBJECT_DEFAULTS.shape;
  const size = objectSize(type, input);
  return { id, type, parent: input.parent ?? null, ...(input.name !== undefined ? { name: input.name } : {}),
    content: { text: input.text ?? defaults.text, ...(type === 'shape' ? { shape: input.shape ?? 'rectangle' } : {}) },
    geometry: { x: input.x ?? (input.center ? input.center.x - size.width / 2 : 0), y: input.y ?? (input.center ? input.center.y - size.height / 2 : 0), ...size, rotation: input.rotation ?? 0 },
    style: { ...defaults.style, ...input.style } };
}

export const CONNECTOR_STYLE: Connection['style'] = { stroke: '#4f6357', arrow: 'end' };
