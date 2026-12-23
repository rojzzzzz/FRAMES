import { canvasGeometry, MAX_AREA_OBJECTS, MAX_AREA_POINTS, MAX_COORDINATE, type Area, type Board, type BoardObject, type Geometry, type StrokePoint } from './board-model.ts';
import { bounds, drawnGeometry, VIEW_MARGIN, type Region } from './board-region.ts';

/** Samples per side of an object's box, and along a pen drawing's line, when measuring how much of it a loop holds. */
const SAMPLES = 5, LINE_SAMPLES = 100;

/** A point of an object's own box, as fractions of its size, on the canvas. */
function onCanvas({ x, y, width, height, rotation }: Geometry, u: number, v: number): StrokePoint {
  const angle = rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = (u - 0.5) * width, dy = (v - 0.5) * height;
  return [x + width / 2 + dx * cos - dy * sin, y + height / 2 + dx * sin + dy * cos];
}

function inside([x, y]: StrokePoint, loop: StrokePoint[]) {
  let within = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i]!, [xj, yj] = loop[j]!;
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** Points spread evenly along a pen drawing's line, as fractions of its box. */
function alongLine(line: StrokePoint[]): StrokePoint[] {
  const lengths = line.slice(1).map(([x, y], i) => Math.hypot(x - line[i]![0], y - line[i]![1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  // A dot has no length to spread along.
  if (!total) return line;
  const step = total / LINE_SAMPLES, points: StrokePoint[] = [];
  let walked = 0;
  for (const [i, length] of lengths.entries()) {
    const [fromX, fromY] = line[i]!, [toX, toY] = line[i + 1]!;
    while (walked + step / 2 <= length) {
      const t = (walked + step / 2) / length;
      points.push([fromX + (toX - fromX) * t, fromY + (toY - fromY) * t]);
      walked += step;
    }
    walked -= length;
  }
  return points;
}

/** An even grid over a box, as fractions of its size. */
const grid: StrokePoint[] = Array.from({ length: SAMPLES * SAMPLES }, (_, i) => [(i % SAMPLES + 0.5) / SAMPLES, (Math.floor(i / SAMPLES) + 0.5) / SAMPLES]);

/** How much of an object a loop holds, from 0 to 1: of its box, or of a pen drawing's line. */
function shareInside(board: Board, object: BoardObject, loop: StrokePoint[]) {
  const geometry = canvasGeometry(board, object.id);
  const samples = object.type === 'stroke' ? alongLine(object.content.points as StrokePoint[]) : grid;
  return samples.filter(([u, v]) => inside(onCanvas(geometry, u, v), loop)).length / samples.length;
}

/**
 * The objects with most of their area inside a loop drawn on the canvas, in board order. A pen drawing counts by its line.
 * A group shows nothing of its own, so its members stand for it.
 */
export function circledObjects(board: Board, loop: StrokePoint[]): string[] {
  if (loop.length < 3) return [];
  const byId = new Map(board.objects.map(item => [item.id, item]));
  return board.order.filter(id => {
    const object = byId.get(id)!;
    return object.type !== 'group' && shareInside(board, object, loop) > 0.5;
  }).slice(0, MAX_AREA_OBJECTS);
}

/**
 * The area a released loop attaches to a message, or undefined when it attaches none. The loop is thinned first, so what is
 * caught is judged against the shape that gets saved and shown, and a long drag costs no more to judge than a short one.
 */
export function areaOf(board: Board, loop: StrokePoint[]): Area | undefined {
  const points = simplifyLoop(loop);
  // Fewer than three points enclose nothing, and no message may hold them.
  if (points.length < 3) return;
  const objectIds = circledObjects(board, points);
  return objectIds.length ? { points, objectIds } : undefined;
}

/** How far a point is from the straight line between two others, or from their spot when they meet. */
function distance([x, y]: StrokePoint, [fromX, fromY]: StrokePoint, [toX, toY]: StrokePoint) {
  const dx = toX - fromX, dy = toY - fromY, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - fromX) * dx + (y - fromY) * dy) / length)) : 0;
  return Math.hypot(x - fromX - t * dx, y - fromY - t * dy);
}

/** Ramer–Douglas–Peucker: the points a path needs to stay within `tolerance` of itself. */
function reduce(path: StrokePoint[], tolerance: number): StrokePoint[] {
  const kept = new Set([0, path.length - 1]), spans: [number, number][] = [[0, path.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    let farthest = 0, at = 0;
    for (let i = from + 1; i < to; i++) {
      const away = distance(path[i]!, path[from]!, path[to]!);
      if (away > farthest) { farthest = away; at = i; }
    }
    if (farthest > tolerance) { kept.add(at); spans.push([from, at], [at, to]); }
  }
  return path.filter((_, i) => kept.has(i));
}

/** A drawn loop as it is stored: at most `MAX_AREA_POINTS` corners, in whole units on the board. */
export function simplifyLoop(loop: StrokePoint[]): StrokePoint[] {
  let tolerance = 1.5, kept = reduce(loop, tolerance);
  while (kept.length > MAX_AREA_POINTS) kept = reduce(loop, tolerance *= 1.5);
  const whole = (value: number) => Math.round(Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, value))) || 0;
  return kept.map(([x, y]) => [whole(x), whole(y)]);
}

/** The board area a picture of a circled area frames: its loop, with the whole of each listed object still reaching into it. */
export function areaRegion(board: Board, { points, objectIds }: Area): Region {
  const corner = ([x, y]: StrokePoint) => ({ geometry: { x, y, width: 0, height: 0, rotation: 0 } });
  const loop = bounds(points.map(corner));
  const listed = new Set(objectIds);
  const reaching = board.objects.filter(object => listed.has(object.id))
    .map(object => ({ geometry: drawnGeometry(object, canvasGeometry(board, object.id)) }))
    .filter(item => {
      const box = bounds([item]);
      return box.x < loop.x + loop.width && loop.x < box.x + box.width && box.y < loop.y + loop.height && loop.y < box.y + box.height;
    });
  const all = bounds([...points.map(corner), ...reaching]);
  return { x: all.x - VIEW_MARGIN, y: all.y - VIEW_MARGIN, width: all.width + 2 * VIEW_MARGIN, height: all.height + 2 * VIEW_MARGIN };
}
