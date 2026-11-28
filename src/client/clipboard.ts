import { clone, CONTAINER_TYPES, subtree, type Board, type BoardObject, type Connection } from '../domain/board';

/** Copied objects, with everything inside them and the connectors between them. */
export type Clip = {
  format: 'frames-clip'; version: 1;
  objects: BoardObject[]; connections: Connection[];
  /** Canvas position of each copied top-level object, used when its container is not on the board it is pasted into. */
  canvas: Record<string, { x: number; y: number }>;
};
/** The clipboard type FRAMES writes, next to plain text, so a FRAMES copy replaces any picture left on the clipboard. */
export const CLIP_TYPE = 'application/x-frames-clip+json';

function canvasPosition(board: Board, object: BoardObject) {
  let { x, y } = object.geometry;
  for (let parent = board.objects.find(o => o.id === object.parent); parent; parent = board.objects.find(o => o.id === parent!.parent)) { x += parent.geometry.x; y += parent.geometry.y; }
  return { x, y };
}
/** Copies the objects `ids`, each once even when it sits inside another copied object, in their stacking order. */
export function copyObjects(board: Board, ids: string[]): Clip {
  const chosen = new Set(ids.filter(id => board.objects.some(o => o.id === id)));
  const roots = [...chosen].filter(id => ![...chosen].some(other => other !== id && subtree(board, other).includes(id)));
  const copied = new Set(roots.flatMap(id => subtree(board, id)));
  const objects = board.order.filter(id => copied.has(id)).map(id => clone(board.objects.find(o => o.id === id)!));
  const connections = board.connections.filter(c => copied.has(c.ends.source.objectId) && copied.has(c.ends.target.objectId)).map(clone);
  return { format: 'frames-clip', version: 1, objects, connections, canvas: Object.fromEntries(roots.map(id => [id, canvasPosition(board, board.objects.find(o => o.id === id)!)])) };
}
export const writeClip = (clip: Clip) => JSON.stringify(clip);
export function readClip(text: string): Clip | undefined {
  try {
    const clip = JSON.parse(text);
    return clip?.format === 'frames-clip' && clip.version === 1 && Array.isArray(clip.objects) && Array.isArray(clip.connections) && clip.canvas && typeof clip.canvas === 'object' ? clip : undefined;
  } catch { return undefined; }
}

/**
 * New objects and connectors for pasting `clip` into `board`, moved by `offset`. A top-level object goes back into the container it was copied
 * from when that container is on the board, and onto the canvas otherwise. Pictures the board has no file for are left out and counted in `missing`.
 */
export function pasteClip(board: Board, clip: Clip, offset: { x: number; y: number }) {
  const has = (o: BoardObject) => o.type !== 'image' || (typeof o.content.assetId === 'string' && Object.hasOwn(board.assets, o.content.assetId));
  const kept = clip.objects.filter(has), ids = new Map<string, string>(kept.map(o => [o.id, crypto.randomUUID()])), now = new Date().toISOString();
  const fresh = { incarnation: 0, revision: 0, provenance: { createdBy: board.ownerId, createdAt: now, updatedBy: board.ownerId, updatedAt: now } };
  const roots: string[] = [];
  const objects = kept.map((o): BoardObject => {
    const copy = clone(o), id = ids.get(o.id)!, versions = Object.fromEntries(Object.keys(o.versions).map(k => [k, 0])) as BoardObject['versions'];
    let parent = o.parent ? ids.get(o.parent) ?? null : null, { x, y } = copy.geometry;
    if (!o.parent || !ids.has(o.parent)) {
      roots.push(id);
      const container = board.objects.find(c => c.id === o.parent && CONTAINER_TYPES.includes(c.type));
      parent = container?.id ?? null;
      if (!container) ({ x, y } = clip.canvas[o.id] ?? copy.geometry);
      x += offset.x; y += offset.y;
    }
    return { ...copy, ...fresh, id, parent, versions, geometry: { ...copy.geometry, x, y } };
  });
  const connections = clip.connections.filter(c => ids.has(c.ends.source.objectId) && ids.has(c.ends.target.objectId)).map((c): Connection => {
    const copy = clone(c);
    return { ...copy, ...fresh, id: crypto.randomUUID(), versions: { ends: 0, label: 0, style: 0 },
      ends: { ...copy.ends, source: { ...copy.ends.source, objectId: ids.get(c.ends.source.objectId)! }, target: { ...copy.ends.target, objectId: ids.get(c.ends.target.objectId)! } } };
  });
  return { objects, connections, roots, missing: clip.objects.length - kept.length };
}
