import { MarkerType, type Edge } from '@xyflow/react';
import { objectName, type Board } from '../domain/board';
import type { ObjectNode } from './canvas-object';
import { objectMediaType } from './board-assets';
import { generatedObjectSources, hiddenMessages, messageCount } from './discussion';
import { pendingReviews } from './agent-conflicts';
import { boardPaint } from './theme';

/** Parents come before their contents, as the canvas requires; stacking still follows the board order. */
export function nodesFor(board: Board, selected: string[], editing: string | null, me: string, cleared: ReadonlySet<string>): ObjectNode[] {
  const byId = new Map(board.objects.map(o => [o.id, o])), nodes: ObjectNode[] = [], done = new Set<string>();
  const sources = generatedObjectSources(board), reviews = pendingReviews(board), hidden = hiddenMessages(board, cleared);
  const visit = (id: string) => {
    const o = byId.get(id); if (!o || done.has(id)) return;
    done.add(id); if (o.parent) visit(o.parent);
    const messages = messageCount(board, o.id, hidden);
    nodes.push({ id: o.id, type: 'boardObject', data: { object: o, editing: o.id === editing, messages, me, source: sources.get(o.id), review: reviews.get(o.id), mediaType: objectMediaType(board, o) }, position: { x: o.geometry.x, y: o.geometry.y }, width: o.geometry.width, height: o.geometry.height, ...(o.parent === null || o.parent === undefined ? {} : { parentId: o.parent }),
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
