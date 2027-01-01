import type { CSSProperties } from 'react';
import { MarkerType, type Edge } from '@xyflow/react';
import { canvasGeometry, CONTAINER_TYPES, FULL_IMAGE, objectName, objectNumbers, objectsById, type Board, type BoardObject, type Geometry, type ImageCrop } from '../domain/board';
import { imagePlacement } from '../domain/image-placement';
import type { ImageSize } from './image-crop';
import type { ObjectNode } from './canvas-object';
import { objectMediaType } from './board-assets';
import { hiddenMessages, messageCounts } from './discussion';
import { pendingReviews } from './agent-conflicts';
import { boardPaint } from './theme';
import { overlaps } from './geometry';
import { linkBox } from './link-box';

/**
 * A card's layer on the board: its place in the board order, doubled so that the page of a live card, one level above the card, lies under the card in front of it
 * and a connector to that card is drawn over the page.
 */
function layers(board: Board): (id: string) => number {
  const at = new Map(board.order.map((id, i) => [id, i * 2]));
  return id => at.get(id) ?? -2;
}

/**
 * Headed Chrome and Edge hand a mouse press to a page from another site only when nothing between the board and its frame transforms it or makes a stacking
 * context (docs/validation/lk-18.md). The canvas places a node by transform and layers it by z-index, so an unrotated live link is placed by left and top instead, at its position
 * on the board. Its parts layer themselves at the same height by `--layer`, so other cards still stack over and under it as they do around any card. A rotated card
 * keeps its transform and its layer, which puts it in the right place but loses the press: its keyboard works.
 */
const liveNodeStyle = ({ x, y }: Geometry, layer: number, rotated: boolean): CSSProperties =>
  ({ '--layer': layer, ...rotated ? {} : { transform: 'none', left: x, top: y, zIndex: 'auto' } } as CSSProperties);

/** What one browser shows of the board, beyond the board itself. */
export type CanvasView = {
  selected: readonly string[]; editing: string | null; me: string; cleared: ReadonlySet<string>;
  imageSizes?: ReadonlyMap<string, ImageSize>; live?: ReadonlySet<string>;
  /** The object a link just led to; a new key starts its pulse again. */
  pulse?: { id: string; key: number } | undefined;
  /** The objects a circled area caught. */
  outlined?: readonly string[] | undefined;
};
type Drawn<T> = { from: readonly unknown[]; item: T };
/**
 * The nodes and connectors a canvas drew last. One whose inputs are all the same is handed back as it was, and React Flow and `CanvasObject` skip it.
 * So everything a node or its `data` is made from belongs in its list of inputs; what an object reads from anywhere else, it must subscribe to.
 */
export class CanvasCache {
  nodes = new Map<string, Drawn<ObjectNode>>();
  edges = new Map<string, Drawn<Edge>>();
}
/** The last item if it was made from the same inputs, else a new one. */
function reuse<T>(last: Drawn<T> | undefined, from: readonly unknown[], make: () => T): Drawn<T> {
  return last?.from.every((value, i) => Object.is(value, from[i])) ? last : { from, item: make() };
}

/** The upright box around a rotated one: two boxes can only overlap where theirs do, and comparing them is cheap. */
function reach({ x, y, width, height, rotation }: Geometry) {
  const angle = rotation * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const dx = (c * width + s * height) / 2, dy = (s * width + c * height) / 2, cx = x + width / 2, cy = y + height / 2;
  return { left: cx - dx, right: cx + dx, top: cy - dy, bottom: cy + dy };
}
/** The objects drawn over a loaded picture that lies behind them. */
function overPictures(board: Board, byId: ReadonlyMap<string, BoardObject>, imageSizes: ReadonlyMap<string, ImageSize>): Set<string> {
  const images: { box: Geometry; around: ReturnType<typeof reach> }[] = [], over = new Set<string>();
  if (!imageSizes.size) return over;
  for (const id of board.order) {
    const object = byId.get(id);
    if (!object || CONTAINER_TYPES.includes(object.type)) continue;
    if (!images.length && object.type !== 'image') continue;
    const box = canvasGeometry(board, id, byId);
    if (object.type === 'image') {
      const natural = imageSizes.get(String(object.content.assetId));
      if (!natural?.width || !natural.height) continue;
      const { insetX, insetY, shownWidth, shownHeight } = imagePlacement(box.width, box.height, natural, (object.content.crop ?? FULL_IMAGE) as ImageCrop);
      const shown = { ...box, x: box.x + insetX, y: box.y + insetY, width: shownWidth, height: shownHeight };
      images.push({ box: shown, around: reach(shown) });
      continue;
    }
    const { left, right, top, bottom } = reach(box);
    if (images.some(({ box: image, around }) => left < around.right && right > around.left && top < around.bottom && bottom > around.top && overlaps(box, image))) over.add(id);
  }
  return over;
}

const NO_SIZES: ReadonlyMap<string, ImageSize> = new Map(), NONE: ReadonlySet<string> = new Set();
/** Parents come before their contents, as the canvas requires; stacking still follows the board order. */
export function nodesFor(board: Board, view: CanvasView, cache = new CanvasCache()): ObjectNode[] {
  const { editing, me, cleared, imageSizes = NO_SIZES, live = NONE, pulse } = view;
  const byId = objectsById(board), layerOf = layers(board), selected = new Set(view.selected), outlined = new Set(view.outlined);
  const over = overPictures(board, byId, imageSizes), reviews = pendingReviews(board), messagesOn = messageCounts(board, hiddenMessages(board, cleared));
  let numbers: Map<string, number> | undefined;
  const nodes: ObjectNode[] = [], drawn: CanvasCache['nodes'] = new Map(), done = new Set<string>();
  const visit = (id: string) => {
    const o = byId.get(id); if (!o || done.has(id)) return;
    done.add(id); if (o.parent) visit(o.parent);
    const isLive = o.type === 'link' && live.has(id), overImage = over.has(id), isEditing = id === editing, messages = messagesOn.get(id) ?? 0, review = reviews.get(id);
    const mediaType = objectMediaType(board, o), isSelected = selected.has(id), layer = layerOf(id), pulseKey = pulse?.id === id ? pulse.key : undefined, isOutlined = outlined.has(id);
    // An object saved before objects had numbers is counted among all the board ever held.
    const number = o.nameNumber ?? (numbers ??= objectNumbers(board)).get(id);
    // Only a live link is placed on the board itself; the canvas places everything else inside its container.
    const place = isLive ? canvasGeometry(board, id, byId) : undefined;
    const from = [o, isLive, overImage, isEditing, messages, me, review?.objectId, review?.requestId, mediaType, board.assets[String(o.content.assetId)]?.name,
      isSelected, layer, pulseKey, isOutlined, number, place?.x, place?.y];
    const next = reuse(cache.nodes.get(id), from, (): ObjectNode => {
      const box = isLive ? linkBox(o, true) : o.geometry;
      const data = { object: o, live: isLive, overImage, editing: isEditing, messages, me, review, mediaType, ...(pulseKey === undefined ? {} : { pulseKey }) };
      return { id, type: 'boardObject', data, position: { x: o.geometry.x, y: o.geometry.y }, width: box.width, height: box.height, ...(o.parent === null || o.parent === undefined ? {} : { parentId: o.parent }),
        ...(place ? { style: liveNodeStyle(place, layer, o.geometry.rotation !== 0) } : {}), ...(isOutlined ? { className: 'circled' } : {}),
        selected: isSelected, zIndex: layer, ariaLabel: objectName(board, number === undefined ? o : { ...o, nameNumber: number }) };
    });
    drawn.set(id, next); nodes.push(next.item);
  };
  board.order.forEach(visit);
  cache.nodes = drawn;
  return nodes;
}
export function edgesFor(board: Board, selected: string | null, cache = new CanvasCache()): Edge[] {
  const layerOf = layers(board), drawn: CanvasCache['edges'] = new Map();
  const edges = board.connections.map(c => {
    // A connector shares the layer of its topmost end: above that end's containers, under objects stacked in front of it.
    const zIndex = Math.max(layerOf(c.ends.source.objectId), layerOf(c.ends.target.objectId)), isSelected = c.id === selected;
    const next = reuse(cache.edges.get(c.id), [c, isSelected, zIndex], (): Edge => {
      const stroke = boardPaint(c.style.stroke, 'outline');
      const marker = { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 };
      return { id: c.id, source: c.ends.source.objectId, sourceHandle: c.ends.source.handle, target: c.ends.target.objectId, targetHandle: c.ends.target.handle, label: c.label || undefined,
        style: { stroke, strokeWidth: 2 }, ...(c.style.arrow !== 'none' ? { markerEnd: marker } : {}), ...(c.style.arrow === 'both' ? { markerStart: marker } : {}),
        selected: isSelected, zIndex };
    });
    drawn.set(c.id, next);
    return next.item;
  });
  cache.edges = drawn;
  return edges;
}
