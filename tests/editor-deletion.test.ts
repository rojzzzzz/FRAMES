import { expect, it } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, diff, type Board } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const save = (base: Board, local: Board, id: string) => applyRequest(base, { id, commands: diff(base, local) }, actor.id);

it.each([false, true])('keeps an incoming child at the same canvas position when its section is deleted (nested: %s)', async nested => {
  const base = applyRequest(createBoard('Board', actor), { id: 'seed', commands: [
    { type: 'create', object: { ...object('outer', 'section'), geometry: { ...object().geometry, x: 500, y: 600 } } },
    { type: 'create', object: { ...object('section', 'section'), parent: nested ? 'outer' : null } },
  ] }, actor.id);
  let authority = base;
  const deleter = new Editor(base, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    deleter.beginGesture();
    deleter.remove('section');
    const incoming = clone(base);
    incoming.objects.push({ ...must(base.objects[0], 'base.objects[0]'), ...object('child'), parent: 'section' }); incoming.order.push('child');
    authority = save(base, incoming, 'add-child');
    deleter.endGesture(); deleter.receive(authority);
    const child = deleter.getSnapshot().board.objects.find(o => o.id === 'child')!;
    expect(child.parent).toBe(nested ? 'outer' : null);
    expect(child.geometry).toMatchObject({ x: 200, y: 200 });
    expect(deleter.absolute('child')).toMatchObject({ x: nested ? 700 : 200, y: nested ? 800 : 200 });
    await deleter.save();
    expect(authority.objects.find(o => o.id === 'child')?.parent).toBe(nested ? 'outer' : null);
    expect(deleter.getSnapshot().board).toEqual(authority);
    expect(() => deleter.reparent('child', null)).not.toThrow();
    await deleter.save();
    expect(deleter.getSnapshot().status).toBe('saved');
    expect(deleter.getSnapshot().board).toEqual(authority);
    expect(authority.objects.some(o => o.id === 'section')).toBe(false);
    expect(authority.objects.find(o => o.id === 'child')?.parent).toBeNull();
  } finally { deleter.dispose(); }
});

it('removes an incoming connector whose endpoint is deleted and saves that result for everyone', async () => {
  const base = applyRequest(createBoard('Board', actor), { id: 'seed', commands: [
    { type: 'create', object: object('a') }, { type: 'create', object: object('b') },
  ] }, actor.id);
  let authority = base;
  const deleter = new Editor(base, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  const collaborator = new Editor(base, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    deleter.remove('a');
    collaborator.connect('a', 'b');
    await collaborator.save();
    deleter.receive(authority);
    expect(deleter.getSnapshot().board.connections).toEqual([]);
    await deleter.save();
    collaborator.receive(authority);
    expect(deleter.getSnapshot().status).toBe('saved');
    expect(deleter.getSnapshot().board).toEqual(authority);
    expect(collaborator.getSnapshot().board).toEqual(authority);
    expect(authority.connections).toEqual([]);
    expect(authority.objects.map(o => o.id)).toEqual(['b']);
  } finally { deleter.dispose(); collaborator.dispose(); }
});

it('can move and drop an object even if its parent is missing', () => {
  const base = applyRequest(createBoard('Board', actor), { id: 'seed', commands: [{ type: 'create', object: object('child') }] }, actor.id);
  must(base.objects[0], 'base.objects[0]').parent = 'missing';
  const editor = new Editor(base);
  try {
    expect(editor.absolute('child')).toMatchObject({ x: 100, y: 100 });
    expect(() => editor.reparent('child', null)).not.toThrow();
    editor.update('child', 'geometry', { x: 300, y: 400 });
    expect(() => editor.settle(['child'])).not.toThrow();
    expect(editor.absolute('child')).toMatchObject({ x: 300, y: 400 });
  } finally { editor.dispose(); }
});
