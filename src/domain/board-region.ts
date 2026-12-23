import { canvasGeometry, isTextSize, type Board, type BoardObject, type Geometry } from './board.ts';

/** An upright board rectangle. */
export type Region = { x: number; y: number; width: number; height: number };

/** The upright box around rotated board rectangles. */
export function bounds(objects: { geometry: Geometry }[]): Region {
  if (!objects.length) return { x: 0, y: 0, width: 1, height: 1 };
  const boxes = objects.map(({ geometry: g }) => {
    const a = g.rotation * Math.PI / 180, w = Math.abs(Math.cos(a) * g.width) + Math.abs(Math.sin(a) * g.height), h = Math.abs(Math.sin(a) * g.width) + Math.abs(Math.cos(a) * g.height);
    return { x: g.x + g.width / 2 - w / 2, y: g.y + g.height / 2 - h / 2, right: g.x + g.width / 2 + w / 2, bottom: g.y + g.height / 2 + h / 2 };
  });
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, width: Math.max(...boxes.map(b => b.right)) - x, height: Math.max(...boxes.map(b => b.bottom)) - y };
}

/** Where an object shows on the canvas: a section's title sits above its box. */
export function drawnGeometry(object: BoardObject, geometry: Geometry): Geometry {
  if (object.type !== 'section' || !isTextSize(object.style.textSize)) return geometry;
  const titleSpace = Math.ceil(object.style.textSize * 1.3) + 14;
  return { ...geometry, y: geometry.y - titleSpace, height: geometry.height + titleSpace };
}

/** The space a view keeps around what it frames. */
export const VIEW_MARGIN = 40;

/**
 * The board area a view of `id` frames: a section or group with what it holds; any other object or a connector
 * with every object its connectors join, directly or through others, and the sections and groups holding them.
 * Undefined when nothing has that ID.
 */
export function regionAround(board: Board, id: string): Region | undefined {
  const connector = board.connections.find(item => item.id === id);
  const start = connector ? connector.ends.source.objectId : id;
  const byId = new Map(board.objects.map(object => [object.id, object]));
  const first = byId.get(start);
  if (!first) return undefined;
  const joined = new Set(connector ? [start, connector.ends.target.objectId] : [start]);
  if (connector || (first.type !== 'section' && first.type !== 'group')) {
    for (let grew = true; grew;) {
      grew = false;
      for (const { ends: { source, target } } of board.connections) {
        if (joined.has(source.objectId) === joined.has(target.objectId)) continue;
        joined.add(source.objectId); joined.add(target.objectId); grew = true;
      }
    }
  }
  // A diagram drawn in a section shows with the section and its title.
  for (const item of [...joined]) for (let parent = byId.get(item)?.parent; parent && byId.has(parent); parent = byId.get(parent)!.parent) joined.add(parent);
  const box = bounds([...joined].flatMap(item => {
    const object = byId.get(item);
    return object ? [{ geometry: drawnGeometry(object, canvasGeometry(board, item)) }] : [];
  }));
  return { x: box.x - VIEW_MARGIN, y: box.y - VIEW_MARGIN, width: box.width + 2 * VIEW_MARGIN, height: box.height + 2 * VIEW_MARGIN };
}

/** The canvas address query that shows only `region`, as visual reads open it. */
export const regionQuery = (region: Region) => '?region=' + [region.x, region.y, region.width, region.height].join(',');

/** The region a canvas address asks to show, if any. */
export function regionOf(search: string): Region | undefined {
  const values = new URLSearchParams(search).get('region')?.split(',').map(Number);
  if (values?.length !== 4 || !values.every(Number.isFinite)) return undefined;
  const [x, y, width, height] = values as [number, number, number, number];
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}
