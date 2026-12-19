import { MarkerType, type Edge } from '@xyflow/react';
import { canvasGeometry, CONTAINER_TYPES, FULL_IMAGE, objectName, type Board, type Geometry, type ImageCrop } from '../domain/board';
import { imagePlacement } from '../domain/image-placement';
import type { ImageSize } from './image-crop';
import type { ObjectNode } from './canvas-object';
import { objectMediaType } from './board-assets';
import { hiddenMessages, messageCount } from './discussion';
import { pendingReviews } from './agent-conflicts';
import { boardPaint } from './theme';
import { overlaps } from './geometry';
import { linkBox } from './link-box';

/** Parents come before their contents, as the canvas requires; stacking still follows the board order. */
export function nodesFor(board: Board, selected: string[], editing: string | null, me: string, cleared: ReadonlySet<string>,
  imageSizes: ReadonlyMap<string, ImageSize> = new Map(), live: ReadonlySet<string> = new Set()): ObjectNode[] {
  const byId = new Map(board.objects.map(o => [o.id, o])), nodes: ObjectNode[] = [], done = new Set<string>();
  const images: Geometry[] = [], overlays = new Set<string>();
  for (const id of board.order) {
    const object = byId.get(id);
    if (!object || CONTAINER_TYPES.includes(object.type)) continue;
    if (!images.length && object.type !== 'image') continue;
    const box = canvasGeometry(board, id);
    if (object.type === 'image') {
      const natural = imageSizes.get(String(object.content.assetId));
      if (!natural?.width || !natural.height) continue;
      const { insetX, insetY, shownWidth, shownHeight } = imagePlacement(box.width, box.height, natural, (object.content.crop ?? FULL_IMAGE) as ImageCrop);
      images.push({ ...box, x: box.x + insetX, y: box.y + insetY, width: shownWidth, height: shownHeight });
    }
    else if (images.some(image => overlaps(box, image))) overlays.add(id);
  }
  const reviews = pendingReviews(board), hidden = hiddenMessages(board, cleared);
  const visit = (id: string) => {
    const o = byId.get(id); if (!o || done.has(id)) return;
    done.add(id); if (o.parent) visit(o.parent);
    const messages = messageCount(board, o.id, hidden), isLive = o.type === 'link' && live.has(o.id), box = isLive ? linkBox(o, true) : o.geometry;
    const data = { object: o, live: isLive, overImage: overlays.has(o.id), editing: o.id === editing, messages, me, review: reviews.get(o.id), mediaType: objectMediaType(board, o) };
    nodes.push({ id: o.id, type: 'boardObject', data, position: { x: o.geometry.x, y: o.geometry.y }, width: box.width, height: box.height, ...(o.parent === null || o.parent === undefined ? {} : { parentId: o.parent }),
      selected: selected.includes(o.id), zIndex: board.order.indexOf(o.id), ariaLabel: objectName(board, o) });
  };
  board.order.forEach(visit);
  return nodes;
}
export function edgesFor(board: Board, selected: string | null): Edge[] {
  return board.connections.map(c => {
    const stroke = boardPaint(c.style.stroke, 'outline');
    const marker = { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 };
    return { id: c.id, source: c.ends.source.objectId, sourceHandle: c.ends.source.handle, target: c.ends.target.objectId, targetHandle: c.ends.target.handle, label: c.label || undefined,
      style: { stroke, strokeWidth: 2 }, ...(c.style.arrow !== 'none' ? { markerEnd: marker } : {}), ...(c.style.arrow === 'both' ? { markerStart: marker } : {}),
      selected: c.id === selected, // A connector shares the layer of its topmost end: above that end's containers, under objects stacked in front of it.
      zIndex: Math.max(board.order.indexOf(c.ends.source.objectId), board.order.indexOf(c.ends.target.objectId)) };
  });
}
