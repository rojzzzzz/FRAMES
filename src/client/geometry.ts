import { OBJECT_SIZE_LIMITS, type Geometry } from '../domain/board';
export const GRID_SIZE = 20;
const snap = (value: number) => Math.round(value / GRID_SIZE) * GRID_SIZE;
/** Snap a container-relative position to the board grid. */
export function snapPosition(position: { x: number; y: number }, origin = { x: 0, y: 0 }) {
  return { x: snap(position.x + origin.x) - origin.x, y: snap(position.y + origin.y) - origin.y };
}
export const normalizeRotation = (degrees: number) => ((degrees % 360) + 360) % 360;

/** Rotated board rectangles overlap only if their projections overlap on all four edge normals. */
export function overlaps(a: Geometry, b: Geometry) {
  const axes = (g: Geometry) => {
    const angle = g.rotation * Math.PI / 180;
    return [{ x: Math.cos(angle), y: Math.sin(angle) }, { x: -Math.sin(angle), y: Math.cos(angle) }];
  };
  const aa = axes(a), bb = axes(b);
  const dx = a.x + a.width / 2 - b.x - b.width / 2, dy = a.y + a.height / 2 - b.y - b.height / 2;
  return [...aa, ...bb].every(axis => {
    const radius = (g: Geometry, directions: typeof aa) => Math.abs(axis.x * directions[0]!.x + axis.y * directions[0]!.y) * g.width / 2
      + Math.abs(axis.x * directions[1]!.x + axis.y * directions[1]!.y) * g.height / 2;
    return Math.abs(dx * axis.x + dy * axis.y) < radius(a, aa) + radius(b, bb);
  });
}
export function resizeGeometry(start: Geometry, dx: number, dy: number, sx: -1 | 1, sy: -1 | 1, snapToGrid = false): Geometry {
  const angle = start.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const limits = OBJECT_SIZE_LIMITS;
  const align = snapToGrid ? snap : (value: number) => value;
  const width = Math.max(limits.width.min, Math.min(limits.width.max, align(start.width + sx * (c * dx + s * dy))));
  const height = Math.max(limits.height.min, Math.min(limits.height.max, align(start.height + sy * (-s * dx + c * dy))));
  const localX = sx * (width - start.width) / 2, localY = sy * (height - start.height) / 2;
  return { ...start, x: start.x + (start.width - width) / 2 + c * localX - s * localY,
    y: start.y + (start.height - height) / 2 + s * localX + c * localY, width, height };
}
