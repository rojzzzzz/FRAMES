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
/** What a corner drag may do to an object: its smallest size, and a lock that ties the height to the width as `chrome + width * height / width` of the content ratio. */
export interface ResizeRule { minWidth: number; minHeight: number; lock?: { chrome: number; width: number; height: number } }
const FREE: ResizeRule = { minWidth: 0, minHeight: 0 };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The drag that an arrow-key step on the corner (sx, sy) stands for. On a locked box the other side follows, along the box's own axes. */
export function keyDrag(start: Geometry, x: number, y: number, sx: -1 | 1, sy: -1 | 1, rule?: ResizeRule) {
  if (!rule?.lock) return { dx: x, dy: y };
  const k = rule.lock.height / rule.lock.width, outward = sx * sy;
  const alongX = x || y * outward / k, alongY = y || x * outward * k;
  const angle = start.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  return { dx: c * alongX - s * alongY, dy: s * alongX + c * alongY };
}
/**
 * The geometry after dragging the corner (sx, sy) by (dx, dy) board units, with the opposite corner fixed. A rule adds minimums, which never push a smaller
 * object up, and a lock: the width then follows the pointer's nearest point on the locked proportions.
 */
export function resizeGeometry(start: Geometry, dx: number, dy: number, sx: -1 | 1, sy: -1 | 1, snapToGrid = false, rule: ResizeRule = FREE): Geometry {
  const angle = start.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const limits = OBJECT_SIZE_LIMITS;
  const align = snapToGrid ? snap : (value: number) => value;
  const reachedWidth = start.width + sx * (c * dx + s * dy), reachedHeight = start.height + sy * (-s * dx + c * dy);
  const minWidth = Math.max(limits.width.min, Math.min(rule.minWidth, start.width)), minHeight = Math.max(limits.height.min, Math.min(rule.minHeight, start.height));
  let width: number, height: number;
  if (rule.lock) {
    const { chrome, width: lockWidth, height: lockHeight } = rule.lock, k = lockHeight / lockWidth;
    width = Math.round(clamp(align((reachedWidth + k * (reachedHeight - chrome)) / (1 + k * k)),
      Math.max(minWidth, (minHeight - chrome) / k), Math.min(limits.width.max, (limits.height.max - chrome) / k)));
    height = Math.round(chrome + width * lockHeight / lockWidth);
  } else {
    width = clamp(align(reachedWidth), minWidth, limits.width.max);
    height = clamp(align(reachedHeight), minHeight, limits.height.max);
  }
  const localX = sx * (width - start.width) / 2, localY = sy * (height - start.height) / 2;
  return { ...start, x: start.x + (start.width - width) / 2 + c * localX - s * localY,
    y: start.y + (start.height - height) / 2 + s * localX + c * localY, width, height };
}
