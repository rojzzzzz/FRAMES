import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, parseBoard } from '../src/domain/board';
import { must, object  } from './helpers';

it('saves a reversible image crop without replacing its original asset', async () => {
  const actor = { id: 'host', name: 'Host', kind: 'human' as const };
  const asset = { id: 'a'.repeat(64), mediaType: 'image/png', size: 20, name: 'picture.png' };
  const image = object('picture', 'image'); image.content.assetId = asset.id;
  let authority = applyRequest(createBoard('Crop', actor), { id: 'initial', commands: [{ type: 'asset', asset }, { type: 'create', object: image }] }, actor.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    editor.update('picture', 'crop', { x: 0.25, y: 0, width: 0.5, height: 1 });
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    const reopened = parseBoard(JSON.stringify(authority));
    expect(must(reopened.objects[0], 'reopened.objects[0]').content.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    expect(must(reopened.objects[0], 'reopened.objects[0]').content.assetId).toBe(asset.id);
    await editor.reverse('undo');
    expect(must(authority.objects[0], 'authority.objects[0]').content.crop ?? null).toBeNull();
    await editor.reverse('redo');
    expect(must(authority.objects[0], 'authority.objects[0]').content.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    editor.update('picture', 'crop', null); await editor.save();
    expect(must(authority.objects[0], 'authority.objects[0]').content.crop).toBeNull();
  } finally { editor.dispose(); }
});

it.each([
  { x: -0.1, y: 0, width: 0.5, height: 1 },
  { x: 0.8, y: 0, width: 0.5, height: 1 },
  { x: 0, y: 0, width: 0, height: 1 },
  { x: 0, y: 0, width: '1', height: 1 },
])('rejects invalid crop rectangles without changing the saved board: %j', async crop => {
  const actor = { id: 'host', name: 'Host', kind: 'human' as const };
  const asset = { id: 'a'.repeat(64), mediaType: 'image/png', size: 20, name: 'picture.png' };
  const image = object('picture', 'image'); image.content.assetId = asset.id;
  let authority = applyRequest(createBoard('Crop', actor), { id: 'initial', commands: [{ type: 'asset', asset }, { type: 'create', object: image }] }, actor.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    editor.update('picture', 'crop', crop); await editor.save();
    expect(editor.getSnapshot().status).toBe('error');
    expect(must(authority.objects[0], 'authority.objects[0]').content.crop).toBeUndefined();
  } finally { editor.dispose(); }
});
