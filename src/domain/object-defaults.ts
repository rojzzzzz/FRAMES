import type { BoardObject, Connection, Geometry, NewObject, ObjectStyle, ShapeKind } from './board.ts';
import { youtubeLink } from './link-embed.ts';

export const BOARD_PALETTE = {
  ink: '#16171a',
  paper: '#ffffff',
  boundary: '#70776e',
  mint: '#d9f8e5',
  lilac: '#ebe4ff',
  amber: '#fff0c4',
} as const;

type ObjectDefault = Pick<BoardObject, 'style'> & { text: string };
export const OBJECT_DEFAULTS: Record<string, ObjectDefault> & { shape: ObjectDefault; text: ObjectDefault } = {
  note: { text: '', style: { fill: BOARD_PALETTE.mint, stroke: 'transparent', color: BOARD_PALETTE.ink } },
  text: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: BOARD_PALETTE.ink } },
  shape: { text: '', style: { fill: BOARD_PALETTE.lilac, stroke: BOARD_PALETTE.boundary, color: BOARD_PALETTE.ink } },
  image: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: BOARD_PALETTE.ink } },
  document: { text: '', style: { fill: BOARD_PALETTE.paper, stroke: BOARD_PALETTE.boundary, color: BOARD_PALETTE.ink } },
  link: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: BOARD_PALETTE.ink } },
  sticker: { text: '', style: { fill: 'transparent', stroke: 'transparent', color: BOARD_PALETTE.ink } },
  group: { text: '', style: { fill: 'transparent', stroke: BOARD_PALETTE.boundary, color: BOARD_PALETTE.ink } },
  section: { text: 'Section', style: { fill: BOARD_PALETTE.paper, stroke: BOARD_PALETTE.boundary, color: BOARD_PALETTE.ink } }
};

type ObjectPlacement = Partial<Geometry> & { parent?: string | null | undefined; center?: { x: number; y: number } };
export type ObjectOptions = ObjectPlacement & { name?: string; text?: string; shape?: ShapeKind | undefined; style?: Partial<ObjectStyle>; url?: string };

/** Shared initial geometry; explicit dimensions always win. */
export function objectSize(type: string, input: ObjectOptions = {}) {
  if (type === 'link') {
    const video = input.url && youtubeLink(input.url);
    return { width: input.width ?? (video ? 332 : 240), height: input.height ?? (video ? 254 : 264) };
  }
  return { width: input.width ?? (type === 'section' ? 640 : input.shape === 'circle' || input.shape === 'rounded' ? 180 : 240),
    height: input.height ?? (type === 'section' ? 420 : 180) };
}

/** Semantic creation defaults, independent of browser state, identity and attribution. */
export function createObject(id: string, type: BoardObject['type'], input: ObjectOptions = {}): NewObject & { parent: string | null } {
  const defaults = OBJECT_DEFAULTS[type] ?? OBJECT_DEFAULTS.shape;
  const size = objectSize(type, input);
  return { id, type, parent: input.parent ?? null, ...(input.name !== undefined ? { name: input.name } : {}),
    content: { text: input.text ?? defaults.text, ...(type === 'shape' ? { shape: input.shape ?? 'rectangle' } : {}) },
    geometry: { x: input.x ?? (input.center ? input.center.x - size.width / 2 : 0), y: input.y ?? (input.center ? input.center.y - size.height / 2 : 0), ...size, rotation: input.rotation ?? 0 },
    style: { ...defaults.style, ...input.style } };
}

export const CONNECTOR_STYLE: Connection['style'] = { stroke: BOARD_PALETTE.boundary, arrow: 'end' };
