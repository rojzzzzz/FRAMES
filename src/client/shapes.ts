import type { ShapeKind } from '../domain/board';

type Size = { width: number; height: number };
const icon = (width: number, height: number): Size => ({ width, height });
/** The Shape picker, in the board's kind order, with each kind's name and icon size. */
export const SHAPE_PICKER: readonly { id: ShapeKind; name: string; icon: Size }[] = [
  { id: 'rectangle', name: 'Rectangle', icon: icon(30, 20) }, { id: 'circle', name: 'Circle', icon: icon(22, 22) }, { id: 'pill', name: 'Pill', icon: icon(32, 16) },
  { id: 'diamond', name: 'Diamond', icon: icon(28, 22) }, { id: 'rounded', name: 'Rounded square', icon: icon(22, 22) }, { id: 'hexagon', name: 'Hexagon', icon: icon(28, 22) },
  { id: 'parallelogram', name: 'Parallelogram', icon: icon(30, 20) }, { id: 'cylinder', name: 'Cylinder', icon: icon(22, 24) }, { id: 'horizontal-cylinder', name: 'Horizontal cylinder', icon: icon(30, 20) },
  { id: 'document', name: 'Document', icon: icon(28, 22) }, { id: 'cloud', name: 'Cloud', icon: icon(30, 22) }, { id: 'person', name: 'Person', icon: icon(22, 24) }, { id: 'table', name: 'Table', icon: icon(28, 22) }
];
export const shapeName = (kind: ShapeKind) => SHAPE_PICKER.find(k => k.id === kind)!.name;
/** The size a new shape is placed at: circles and rounded squares start square. */
export const shapeSize = (kind: ShapeKind): Size => kind === 'circle' || kind === 'rounded' ? { width: 180, height: 180 } : { width: 240, height: 180 };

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
    case 'hexagon': { const point = Math.min(W / 4, H / 2); return { body: polygon([L + point, T], [R - point, T], [R, cy], [R - point, B], [L + point, B], [L, cy]), details: '' }; }
    case 'parallelogram': { const slant = Math.min(W / 4, H / 2); return { body: polygon([L + slant, T], [R, T], [R - slant, B], [L, B]), details: '' }; }
    case 'cylinder': {
      const rx = W / 2, rim = Math.min(H * 0.15, W * 0.25);
      return { body: `M${p(L, T + rim)} ${arc(rx, rim, cx, T)} ${arc(rx, rim, R, T + rim)} L${p(R, B - rim)} ${arc(rx, rim, cx, B)} ${arc(rx, rim, L, B - rim)} Z`,
        details: `M${p(L, T + rim)} ${arc(rx, rim, cx, T + 2 * rim, false)} ${arc(rx, rim, R, T + rim, false)}` };
    }
    case 'horizontal-cylinder': {
      const ry = H / 2, rim = Math.min(W * 0.15, H * 0.25);
      return { body: `M${p(L + rim, T)} L${p(R - rim, T)} ${arc(rim, ry, R, cy)} ${arc(rim, ry, R - rim, B)} L${p(L + rim, B)} ${arc(rim, ry, L, cy)} ${arc(rim, ry, L + rim, T)} Z`,
        details: `M${p(R - rim, T)} ${arc(rim, ry, R - 2 * rim, cy, false)} ${arc(rim, ry, R - rim, B, false)}` };
    }
    case 'document': {
      const wave = Math.min(H * 0.12, 22);
      return { body: `M${p(L, T)} L${p(R, T)} L${p(R, B - wave)} C${p(R - W * 0.4, B - 2 * wave)} ${p(L + W * 0.4, B)} ${p(L, B - wave)} Z`, details: '' };
    }
    case 'cloud': {
      const u = (x: number, y: number) => p(L + x * W, T + y * H);
      return { body: `M${u(.22, .92)} C${u(.06, .92)} ${u(0, .76)} ${u(.08, .62)} C${u(0, .46)} ${u(.1, .3)} ${u(.26, .32)} C${u(.28, .1)} ${u(.5, 0)} ${u(.64, .16)} C${u(.76, .04)} ${u(.98, .14)} ${u(.94, .4)} C${u(1, .5)} ${u(1, .86)} ${u(.8, .9)} C${u(.72, 1)} ${u(.32, 1)} ${u(.22, .92)} Z`, details: '' };
    }
    case 'person': {
      const head = Math.min(W * 0.2, H * 0.2), top = T + 2 * head + H * 0.06, shoulder = Math.min(W / 2, B - top) * 0.6;
      return { body: `${ellipse(cx, T + head, head, head)} M${p(L, B)} L${p(L, top + shoulder)} ${arc(shoulder, shoulder, L + shoulder, top)} L${p(R - shoulder, top)} ${arc(shoulder, shoulder, R, top + shoulder)} L${p(R, B)} Z`, details: '' };
    }
    case 'table': {
      const header = T + Math.min(40, H * 0.3);
      return { body: rectangle, details: `M${p(L, header)} L${p(R, header)} M${p(cx, header)} L${p(cx, B)}` };
    }
  }
}
