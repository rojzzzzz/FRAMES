import type { BoardObject } from '../domain/board';

/** The shapes the Shape picker offers, in picker order, with the size of their picker icon. A shape object names its kind in `content.shape`. */
export const SHAPE_KINDS = [
  { id: 'rectangle', name: 'Rectangle', icon: [30, 20] }, { id: 'circle', name: 'Circle', icon: [22, 22] }, { id: 'pill', name: 'Pill', icon: [32, 16] },
  { id: 'diamond', name: 'Diamond', icon: [28, 22] }, { id: 'rounded', name: 'Rounded square', icon: [22, 22] }, { id: 'hexagon', name: 'Hexagon', icon: [28, 22] },
  { id: 'parallelogram', name: 'Parallelogram', icon: [30, 20] }, { id: 'cylinder', name: 'Cylinder', icon: [22, 24] }, { id: 'horizontal-cylinder', name: 'Horizontal cylinder', icon: [30, 20] },
  { id: 'document', name: 'Document', icon: [28, 22] }, { id: 'cloud', name: 'Cloud', icon: [30, 22] }, { id: 'person', name: 'Person', icon: [22, 24] }, { id: 'table', name: 'Table', icon: [28, 22] }
] as const;
export type ShapeKind = typeof SHAPE_KINDS[number]['id'];
const known = new Set<string>(SHAPE_KINDS.map(k => k.id));

/** Shapes saved before the library, or of a kind this version does not know, draw as rectangles. */
export function shapeKind(object: Pick<BoardObject, 'content'>): ShapeKind {
  const kind = object.content.shape;
  return typeof kind === 'string' && known.has(kind) ? kind as ShapeKind : 'rectangle';
}

/**
 * The outline of a shape in a `width` × `height` box, in the box's own pixels, so corners and curves stay crisp at any size.
 * `body` is filled and stroked; `details` (rims, table rules) is stroked only and may be empty.
 */
export function shapeOutline(kind: ShapeKind, width: number, height: number): { body: string; details: string } {
  const inset = 1, L = inset, T = inset, R = width - inset, B = height - inset, W = R - L, H = B - T, cx = L + W / 2, cy = T + H / 2;
  const n = (v: number) => Math.round(v * 100) / 100, p = (x: number, y: number) => `${n(x)} ${n(y)}`;
  // Quarter arcs only, so every extreme of a curve is a path point.
  const arc = (rx: number, ry: number, x: number, y: number, clockwise = true) => `A${n(rx)} ${n(ry)} 0 0 ${clockwise ? 1 : 0} ${p(x, y)}`;
  const rounded = (r: number) => `M${p(L + r, T)} L${p(R - r, T)} ${arc(r, r, R, T + r)} L${p(R, B - r)} ${arc(r, r, R - r, B)} L${p(L + r, B)} ${arc(r, r, L, B - r)} L${p(L, T + r)} ${arc(r, r, L + r, T)} Z`;
  const ellipse = (x: number, y: number, rx: number, ry: number) => `M${p(x, y - ry)} ${arc(rx, ry, x + rx, y)} ${arc(rx, ry, x, y + ry)} ${arc(rx, ry, x - rx, y)} ${arc(rx, ry, x, y - ry)} Z`;
  const polygon = (...points: [number, number][]) => `M${points.map(([x, y]) => p(x, y)).join(' L')} Z`;
  const rectangle = polygon([L, T], [R, T], [R, B], [L, B]);
  switch (kind) {
    case 'rectangle': return { body: rectangle, details: '' };
    case 'circle': return { body: ellipse(cx, cy, W / 2, H / 2), details: '' };
    case 'pill': return { body: rounded(Math.min(W, H) / 2), details: '' };
    case 'rounded': return { body: rounded(Math.min(16, W / 4, H / 4)), details: '' };
    case 'diamond': return { body: polygon([cx, T], [R, cy], [cx, B], [L, cy]), details: '' };
    case 'hexagon': { const k = Math.min(W / 4, H / 2); return { body: polygon([L + k, T], [R - k, T], [R, cy], [R - k, B], [L + k, B], [L, cy]), details: '' }; }
    case 'parallelogram': { const k = Math.min(W / 4, H / 2); return { body: polygon([L + k, T], [R, T], [R - k, B], [L, B]), details: '' }; }
    case 'cylinder': {
      const rx = W / 2, e = Math.min(H * 0.15, W * 0.25);
      return { body: `M${p(L, T + e)} ${arc(rx, e, cx, T)} ${arc(rx, e, R, T + e)} L${p(R, B - e)} ${arc(rx, e, cx, B)} ${arc(rx, e, L, B - e)} Z`,
        details: `M${p(L, T + e)} ${arc(rx, e, cx, T + 2 * e, false)} ${arc(rx, e, R, T + e, false)}` };
    }
    case 'horizontal-cylinder': {
      const ry = H / 2, e = Math.min(W * 0.15, H * 0.25);
      return { body: `M${p(L + e, T)} L${p(R - e, T)} ${arc(e, ry, R, cy)} ${arc(e, ry, R - e, B)} L${p(L + e, B)} ${arc(e, ry, L, cy)} ${arc(e, ry, L + e, T)} Z`,
        details: `M${p(R - e, T)} ${arc(e, ry, R - 2 * e, cy, false)} ${arc(e, ry, R - e, B, false)}` };
    }
    case 'document': {
      const a = Math.min(H * 0.12, 22);
      return { body: `M${p(L, T)} L${p(R, T)} L${p(R, B - a)} C${p(R - W * 0.4, B - 2 * a)} ${p(L + W * 0.4, B)} ${p(L, B - a)} Z`, details: '' };
    }
    case 'cloud': {
      const u = (x: number, y: number) => p(L + x * W, T + y * H);
      return { body: `M${u(.22, .92)} C${u(.06, .92)} ${u(0, .76)} ${u(.08, .62)} C${u(0, .46)} ${u(.1, .3)} ${u(.26, .32)} C${u(.28, .1)} ${u(.5, 0)} ${u(.64, .16)} C${u(.76, .04)} ${u(.98, .14)} ${u(.94, .4)} C${u(1, .5)} ${u(1, .86)} ${u(.8, .9)} C${u(.72, 1)} ${u(.32, 1)} ${u(.22, .92)} Z`, details: '' };
    }
    case 'person': {
      const r = Math.min(W * 0.2, H * 0.2), top = T + 2 * r + H * 0.06, k = Math.min(W / 2, B - top) * 0.6;
      return { body: `${ellipse(cx, T + r, r, r)} M${p(L, B)} L${p(L, top + k)} ${arc(k, k, L + k, top)} L${p(R - k, top)} ${arc(k, k, R, top + k)} L${p(R, B)} Z`, details: '' };
    }
    case 'table': {
      const header = T + Math.min(40, H * 0.3);
      return { body: rectangle, details: `M${p(L, header)} L${p(R, header)} M${p(cx, header)} L${p(cx, B)}` };
    }
  }
}
