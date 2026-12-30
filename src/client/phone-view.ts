import type { Viewport } from '@xyflow/react';
import { canvasGeometry, type Board, type Geometry } from '../domain/board';

/** The room the phone's bars take from the canvas, and the space kept beside an object. */
const TOP = 84, BOTTOM = 96, EDGE = 12, SIDE = 24;
/** The top of an object whose rotate handle stays clear of the pills. */
const TURNED = 118;
/** The space a section's title takes above its frame. */
const TITLE = 36;
/** The smallest zoom that leaves board text readable on a phone, and the one an object is brought up to. */
const READABLE = 0.6, FULL = 1.05, CLOSEST = 1.6;
type Box = Pick<Geometry, 'x' | 'y' | 'width' | 'height'>;
/** The canvas a phone shows. `onSide` is a phone lying on its side, whose pills make way for typing. */
type Stage = { width: number; height: number; onSide?: boolean };

/** The items as they are read: left to right along a row, then the next row. Items whose middles are level with the first of a row share it. */
export function inReadingOrder<T>(items: readonly T[], boxOf: (item: T) => Box): T[] {
  const rest = [...items].sort((a, b) => boxOf(a).y - boxOf(b).y), ordered: T[] = [];
  while (rest.length) {
    const first = boxOf(rest[0]!), end = first.y + first.height;
    const row = rest.filter(item => boxOf(item).y + boxOf(item).height / 2 < end);
    const taken = row.length ? row : [rest[0]!];
    ordered.push(...taken.sort((a, b) => boxOf(a).x - boxOf(b).x));
    for (const item of taken) rest.splice(rest.indexOf(item), 1);
  }
  return ordered;
}

/** The view that starts reading a section: its title and left edge, no smaller than text can be read. */
export function sectionView(box: Box, stage: Stage): Viewport {
  const zoom = Math.min(1, Math.max(READABLE, (stage.width - 2 * EDGE) / box.width));
  return { x: EDGE - box.x * zoom, y: 72 + (TITLE - box.y) * zoom, zoom };
}

/** The first view of a board without sections: all of it when text can still be read, otherwise from its first object on. */
export function openingView(boxes: readonly Box[], stage: Stage): Viewport {
  const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
  const width = Math.max(...boxes.map(box => box.x + box.width)) - left, height = Math.max(...boxes.map(box => box.y + box.height)) - top;
  const room = stage.height - TOP - BOTTOM, zoom = Math.min(1, (stage.width - 2 * EDGE) / width, room / height);
  if (zoom >= READABLE) return { x: (stage.width - width * zoom) / 2 - left * zoom, y: TOP + (room - height * zoom) / 2 - top * zoom, zoom };
  const first = inReadingOrder(boxes, box => box)[0]!;
  return { x: EDGE - first.x * READABLE, y: TOP - first.y * READABLE, zoom: READABLE };
}

/** The view that brings an object up to reading size: in the middle of the room between the bars, or at its top when `typing` leaves half a screen. */
export function objectView(box: Box, stage: Stage, current: number, typing = false): Viewport {
  const zoom = Math.max(READABLE, Math.min(Math.max(FULL, Math.min(current, CLOSEST)), (stage.width - 2 * SIDE) / box.width));
  const room = stage.height - TOP - BOTTOM, spare = typing ? 0 : Math.max(0, (room - box.height * zoom) / 2);
  const left = Math.max(EDGE, (stage.width - box.width * zoom) / 2), top = typing && stage.onSide ? EDGE : TOP + spare;
  return { x: left - box.x * zoom, y: top - box.y * zoom, zoom };
}

/** Whether an object is already at reading size and in view, so a tap leaves the board where it is. One larger than the screen is in view while it covers the middle. */
export function showsWell(box: Box, stage: Stage, { x, y, zoom }: Viewport): boolean {
  const left = x + box.x * zoom, top = y + box.y * zoom, width = box.width * zoom, height = box.height * zoom, best = objectView(box, stage, zoom);
  const across = width > stage.width - 2 * EDGE ? left <= stage.width / 2 && left + width >= stage.width / 2 : left >= 0 && left + width <= stage.width;
  const down = height > stage.height - TOP - BOTTOM ? top <= stage.height / 2 && top + height >= stage.height / 2
    : top >= Math.min(TURNED, best.y + box.y * best.zoom) - 1 && top + height <= stage.height - BOTTOM;
  return zoom >= Math.min(1, best.zoom) && across && down;
}

/** The section at a board point, the one in front where several overlap. */
export function sectionAt(board: Board, point: { x: number; y: number }): string | undefined {
  return board.order.findLast(id => {
    if (board.objects.find(o => o.id === id)?.type !== 'section') return false;
    const { x, y, width, height } = canvasGeometry(board, id);
    return point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height;
  });
}
