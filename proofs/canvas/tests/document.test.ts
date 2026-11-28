import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { NodeChangeset, EdgeChangeset } from '@xyflow/react';
import { parseBoard, serializeBoard, changeNodes, changeEdges, editData } from '../src/document';

const source = readFileSync(new URL('../public/fixtures/board.json', import.meta.url), 'utf8');
describe('versioned document boundary', () => {
  it('round trips every field, Unicode, Markdown and original asset bytes', () => {
    const original = JSON.parse(source);
    expect(parseBoard(serializeBoard(parseBoard(source)))).toEqual(original);
    expect(Buffer.from(original.assets['asset-architecture'].base64, 'base64'))
      .toEqual(readFileSync(new URL('../public/fixtures/architecture.svg', import.meta.url)));
  });
  it('preserves extensions, ordering and bindings through real canvas changes', () => {
    const before = parseBoard(source);
    let after = changeNodes(before, new NodeChangeset([
      { type: 'position', id: 'note-question', position: { x: 44, y: 85 }, dragging: false },
      { type: 'dimensions', id: 'document-findings', dimensions: { width: 500, height: 620 }, setAttributes: true }
    ]));
    after = editData(after, 'document-findings', { text: '# Edited\n\n**Still Markdown** · ñ\n' });
    after = changeEdges(after, new EdgeChangeset([{ type: 'select', id: 'connector-question-answer', selected: true }]));
    const reopened = parseBoard(serializeBoard(after));
    expect(reopened).toEqual(after);
    expect(before.nodes[1].position).toEqual({ x: 30, y: 62 });
    expect(reopened.nodes.map(n => n.id)).toEqual(before.nodes.map(n => n.id));
    expect(reopened.extensions).toEqual(before.extensions);
    expect(reopened.assets).toEqual(before.assets);
    expect(reopened.nodes[1].data.future).toEqual(before.nodes[1].data.future);
    expect(reopened.nodes[1].parentId).toBe('section-research');
    expect(reopened.nodes[4].data.citations).toEqual(before.nodes[4].data.citations);
    expect(reopened.nodes[4].data.conversation).toEqual(before.nodes[4].data.conversation);
    expect(reopened.edges[0]).toEqual({ ...before.edges[0], selected: true });
  });
  it('rejects incompatible and structurally broken documents without migration', () => {
    for (const mutate of [
      (b: any) => b.version = 2,
      (b: any) => b.nodes[1].id = b.nodes[0].id,
      (b: any) => b.edges[0].target = 'missing',
      (b: any) => b.nodes[1].parentId = 'missing',
      (b: any) => delete b.assets['asset-architecture'],
      (b: any) => b.assets['asset-architecture'].base64 = 'broken!',
      (b: any) => b.viewport.zoom = 0
    ]) {
      const b = JSON.parse(source); mutate(b);
      expect(() => parseBoard(JSON.stringify(b))).toThrow();
    }
    expect(() => parseBoard('{')).toThrow();
  });
});
