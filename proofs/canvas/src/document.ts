import { type Node, type Edge, type NodeChangeset, type EdgeChangeset, type Viewport } from '@xyflow/react';

export type BoardNode = Node<Record<string, unknown>> & Record<string, unknown>;
export type BoardEdge = Edge & Record<string, unknown>;
export type Asset = { name: string; mime: string; base64: string; [key: string]: unknown };
export type Board = {
  format: 'frames-canvas-proof'; version: 1; id: string;
  nodes: BoardNode[]; edges: BoardEdge[]; assets: Record<string, Asset>;
  viewport: Viewport; [key: string]: unknown;
};

// Keep the full document as the authority, never rebuild it from rendered nodes.
export function changeNodes(board: Board, changes: NodeChangeset<BoardNode>): Board {
  const nodes = changes.applyTo(board.nodes);
  const ids = new Set(nodes.map(n => n.id));
  return { ...board, nodes, edges: board.edges.filter(e => ids.has(e.source) && ids.has(e.target)) };
}
export function changeEdges(board: Board, changes: EdgeChangeset<BoardEdge>): Board {
  return { ...board, edges: changes.applyTo(board.edges) };
}
export function editData(board: Board, id: string, patch: Record<string, unknown>): Board {
  return { ...board, nodes: board.nodes.map(n => n.id === id ? { ...n, data: { ...n.data, ...patch } } : n) };
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
export function parseBoard(source: string): Board {
  const b: unknown = JSON.parse(source);
  if (!object(b) || b.format !== 'frames-canvas-proof' || b.version !== 1) throw new Error('Unsupported board format or version.');
  if (typeof b.id !== 'string' || !Array.isArray(b.nodes) || !Array.isArray(b.edges) || !object(b.assets) ||
      !object(b.viewport) || !finite(b.viewport.x) || !finite(b.viewport.y) || !finite(b.viewport.zoom) || b.viewport.zoom <= 0)
    throw new Error('Invalid board document.');
  const ids = new Set<string>();
  for (const n of b.nodes) {
    if (!object(n) || typeof n.id !== 'string' || ids.has(n.id) || !object(n.data) || !object(n.position) ||
        !finite(n.position.x) || !finite(n.position.y)) throw new Error('Invalid or duplicate board object.');
    ids.add(n.id);
  }
  const seen = new Set<string>();
  for (const n of b.nodes) {
    if (n.parentId !== undefined && (typeof n.parentId !== 'string' || !seen.has(n.parentId)))
      throw new Error('Groups must precede their children.');
    if (n.type === 'image' && (typeof n.data.assetId !== 'string' || !object(b.assets[n.data.assetId])))
      throw new Error('Missing original image asset.');
    seen.add(n.id);
  }
  const edgeIds = new Set<string>();
  for (const e of b.edges) {
    if (!object(e) || typeof e.id !== 'string' || edgeIds.has(e.id) || typeof e.source !== 'string' ||
        typeof e.target !== 'string' || !ids.has(e.source) || !ids.has(e.target)) throw new Error('Invalid connector binding.');
    edgeIds.add(e.id);
  }
  for (const a of Object.values(b.assets)) {
    if (!object(a) || typeof a.name !== 'string' || typeof a.base64 !== 'string' || typeof a.mime !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(a.base64))
      throw new Error('Invalid original asset.');
  }
  return b as Board;
}
export function serializeBoard(board: Board): string {
  // No allow-list: future fields at every level remain intact.
  return JSON.stringify(board, null, 2) + '\n';
}
