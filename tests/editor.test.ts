import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, BoardError, clone, createBoard, type ChangeRequest } from '../src/domain/board';
import { must, object  } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const initial = () => applyRequest(createBoard('Project', actor), { id: 'initial', commands: [{ type: 'create', object: object('note') }] }, actor.id);
it('keeps edits made during an in-flight save and confirms only the acknowledged state', async () => {
  let authority = initial(), release: (() => void) | undefined, count = 0;
  const editor = new Editor(authority, async request => {
    authority = applyRequest(authority, request, actor.id);
    if (++count === 1) await new Promise<void>(resolve => { release = resolve; });
    return clone(authority);
  });
  try {
    editor.update('note', 'text', 'first'); const saving = editor.save(); expect(editor.getSnapshot().status).toBe('saving');
    editor.update('note', 'text', 'typed while saving'); editor.update('note', 'geometry', { rotation: 35 });
    release!(); await saving;
    expect(editor.getSnapshot().status).toBe('saved'); expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('typed while saving'); expect(must(authority.objects[0], 'authority.objects[0]').geometry.rotation).toBe(35); expect(count).toBe(2);
  } finally { editor.dispose(); }
});
it('retains local work after a lost acknowledgement and retries the same receipt without duplicating it', async () => {
  let authority = initial(), lose = true; const ids: string[] = [];
  const editor = new Editor(authority, async request => {
    ids.push(request.id); authority = applyRequest(authority, request, actor.id);
    if (lose) { lose = false; throw new Error('Connection lost'); } return clone(authority);
  });
  try {
    editor.update('note', 'text', 'kept locally'); await editor.save();
    expect(editor.getSnapshot().status).toBe('error'); expect(must(editor.getSnapshot().board.objects[0], 'editor.getSnapshot().board.objects[0]').content.text).toBe('kept locally');
    editor.update('note', 'text', 'edited after the lost acknowledgement'); editor.update('note', 'geometry', { rotation: 25 });
    await editor.save(); expect(editor.getSnapshot().status).toBe('saved'); expect(ids[0]).toBe(ids[1]); expect(ids[2]).not.toBe(ids[0]); expect(authority.revision).toBe(3);
    expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('edited after the lost acknowledgement'); expect(must(authority.objects[0], 'authority.objects[0]').geometry.rotation).toBe(25);
  } finally { editor.dispose(); }
});
it.each(['existing', 'new'] as const)('saves corrected content after the host rejects an invalid %s note', async kind => {
  let authority = kind === 'existing' ? initial() : createBoard('Project', actor);
  const requests: ChangeRequest[] = [];
  const editor = new Editor(authority, async request => {
    requests.push(clone(request)); authority = applyRequest(authority, request, actor.id); return clone(authority);
  });
  try {
    if (kind === 'new') editor.add(must(initial().objects[0], 'initial().objects[0]'));
    editor.update('note', 'text', 'x'.repeat(200_001));
    editor.update('note', 'geometry', { x: 420 });
    await editor.save();
    expect(editor.getSnapshot().status).toBe('error'); expect(editor.hasUnsaved()).toBe(true);
    expect(editor.getSnapshot().error).toContain('200,000');
    editor.update('note', 'text', 'Corrected without reloading');
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved'); expect(editor.hasUnsaved()).toBe(false);
    expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Corrected without reloading'); expect(must(authority.objects[0], 'authority.objects[0]').geometry.x).toBe(420);
    expect(must(requests[1], 'requests[1]').id).not.toBe(must(requests[0], 'requests[0]').id); expect(authority.history).toHaveLength(kind === 'existing' ? 2 : 1);
  } finally { editor.dispose(); }
});
it('saves a correction made while an invalid request is still awaiting rejection', async () => {
  const invalidText = 'x'.repeat(200_001);
  let authority = initial(), release!: () => void;
  const editor = new Editor(authority, async request => {
    if (request.commands.some(c => c.type === 'set' && c.value === invalidText)) {
      await new Promise<void>(resolve => { release = resolve; });
    }
    authority = applyRequest(authority, request, actor.id); return clone(authority);
  });
  try {
    editor.update('note', 'text', invalidText); const saving = editor.save();
    editor.update('note', 'text', 'Fixed while waiting'); release(); await saving;
    expect(editor.getSnapshot().status).toBe('saved'); expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Fixed while waiting');
  } finally { editor.dispose(); }
});
it('recognizes work restored to its confirmed value after a rejected change', async () => {
  let authority = initial(), calls = 0;
  const editor = new Editor(authority, async request => { calls++; authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    const original = must(authority.objects[0], 'authority.objects[0]').content.text;
    editor.update('note', 'text', 'x'.repeat(200_001)); await editor.save();
    editor.update('note', 'text', original); await editor.save();
    expect(editor.getSnapshot().status).toBe('saved'); expect(editor.hasUnsaved()).toBe(false); expect(calls).toBe(1);
  } finally { editor.dispose(); }
});
it('retries an unreachable-host request before saving edits made after the failure', async () => {
  let authority = initial(), offline = true; const requests: ChangeRequest[] = [];
  const editor = new Editor(authority, async request => {
    requests.push(clone(request)); if (offline) { offline = false; throw new TypeError('Failed to fetch'); }
    authority = applyRequest(authority, request, actor.id); return clone(authority);
  });
  try {
    editor.update('note', 'text', 'Prepared offline'); await editor.save();
    editor.update('note', 'text', 'Edited after failure'); await editor.save();
    expect(editor.getSnapshot().status).toBe('saved'); expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Edited after failure');
    expect(requests[1]).toEqual(requests[0]); expect(must(requests[2], 'requests[2]').id).not.toBe(must(requests[0], 'requests[0]').id);
  } finally { editor.dispose(); }
});

it('keeps an HTML draft when a collaborator registers identical bytes as Markdown first', async () => {
  let authority = initial();
  const asset = { id: 'a'.repeat(64), mediaType: 'text/html', size: 12, name: 'report.html' };
  const editor = new Editor(authority, async request => {
    authority = applyRequest(authority, request, actor.id);
    return clone(authority);
  });
  try {
    editor.addDocument(asset, {}, { x: 100, y: 100, width: 240, height: 160 });
    authority = applyRequest(authority, { id: 'remote-source', commands: [
      { type: 'asset', asset: { ...asset, mediaType: 'text/markdown', name: 'report.md' } },
    ] }, actor.id);
    editor.receive(authority);
    await editor.save();

    expect(editor.getSnapshot()).toMatchObject({ status: 'error', conflict: true });
    expect(must(editor.getSnapshot().board.assets[asset.id], 'editor.getSnapshot().board.assets[asset.id]').mediaType).toBe('text/html');
    expect(authority.objects.map(o => o.type)).toEqual(['note']);
  } finally { editor.dispose(); }
});

it('retries a lost undo acknowledgement with the same receipt', async () => {
  let authority = initial(), loseUndo = true; const ids: string[] = [];
  const editor = new Editor(authority, async request => {
    if (request.revert) ids.push(request.id);
    authority = applyRequest(authority, request, actor.id);
    if (request.revert && loseUndo) { loseUndo = false; throw new Error('Connection lost'); }
    return clone(authority);
  });
  try {
    editor.update('note', 'text', 'Changed'); await editor.save();
    await editor.reverse('undo'); expect(editor.getSnapshot().status).toBe('error');
    await editor.save(); expect(ids[1]).toBe(ids[0]);
    expect(must(editor.getSnapshot().board.objects[0], 'editor.getSnapshot().board.objects[0]').content.text).toBe(must(initial().objects[0], 'initial().objects[0]').content.text);
    expect(editor.canRedo).toBe(true);
  } finally { editor.dispose(); }
});

it('still refuses to overwrite a collaborator edit returned with an undo acknowledgement', async () => {
  let authority = initial();
  authority.participants['other'] = { id: 'other', name: 'Other', kind: 'human' };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requests: ChangeRequest[] = [];
  const editor = new Editor(authority, async request => {
    requests.push(clone(request));
    authority = applyRequest(authority, request, actor.id);
    if (request.revert) await gate;
    return clone(authority);
  });
  try {
    editor.update('note', 'text', 'Mine'); await editor.save();
    const undo = editor.reverse('undo');
    editor.update('note', 'text', 'My later draft');
    const note = must(authority.objects.find(item => item.id === 'note'), 'note');
    authority = applyRequest(authority, { id: 'remote-after-undo', commands: [
      { type: 'set', objectId: 'note', field: 'text', value: 'Collaborator edit', expected: note.versions.text, incarnation: note.incarnation },
    ] }, 'other');
    release(); await undo; await editor.save();
    expect(editor.getSnapshot()).toMatchObject({ status: 'error', conflict: true, error: 'This draft has newer changes on the saved board.' });
    expect(must(editor.getSnapshot().board.objects[0], 'local note').content.text).toBe('My later draft');
    expect(must(authority.objects[0], 'saved note').content.text).toBe('Collaborator edit');
    expect(requests).toHaveLength(2);
  } finally { release(); editor.dispose(); }
});

it('recovers from an undo rejected because another participant saved', async () => {
  let authority = initial(); authority.participants['other'] = { id: 'other', name: 'Other', kind: 'human' };
  const editor = new Editor(authority, async request => clone(authority = applyRequest(authority, request, actor.id)));
  try {
    editor.update('note', 'text', 'Mine'); await editor.save();
    authority = applyRequest(authority, { id: 'remote', commands: [{ type: 'create', object: object('remote') }] }, 'other');
    await editor.reverse('undo'); expect(editor.getSnapshot().conflict).toBe(false);
    expect(editor.receive(authority)).toBe(true);
    expect(editor.getSnapshot().status).toBe('saved'); expect(editor.getSnapshot().error).toBe('');
    expect(editor.getSnapshot().board.objects).toHaveLength(2);
    editor.update('note', 'text', 'Continue'); await editor.save();
    expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Continue');
  } finally { editor.dispose(); }
});

it('does not retry a definitively rejected undo request', async () => {
  let authority = initial(), attempts = 0;
  const editor = new Editor(authority, async request => {
    if (request.revert) { attempts++; throw new BoardError('Not allowed', 403); }
    return clone(authority = applyRequest(authority, request, actor.id));
  });
  try {
    editor.update('note', 'text', 'Change'); await editor.save();
    await editor.reverse('undo'); expect(editor.getSnapshot().error).toBe('Not allowed');
    await editor.save(); expect(attempts).toBe(1);
  } finally { editor.dispose(); }
});
it('keeps an object in front of the section it sits in when it is sent back or a layer down', () => {
  const contained = { ...object('inside'), parent: 'section', geometry: { x: 10, y: 10, width: 100, height: 80, rotation: 0 } };
  const board = applyRequest(createBoard('Project', actor), { id: 'setup', commands: [
    { type: 'create', object: object('below') }, { type: 'create', object: { ...object('section', 'section'), content: { text: 'Section' } } },
    { type: 'create', object: contained }, { type: 'create', object: object('above') },
  ] }, actor.id);
  const editor = new Editor(board, async request => applyRequest(board, request, actor.id));
  try {
    editor.arrange(['inside'], 'back');
    expect(editor.getSnapshot().board.order).toEqual(['below', 'section', 'inside', 'above']);
    editor.layer('inside', -1);
    expect(editor.getSnapshot().board.order).toEqual(['below', 'section', 'inside', 'above']);
    editor.layer('section', 1);
    expect(editor.getSnapshot().board.order).toEqual(['below', 'section', 'inside', 'above']);
  } finally { editor.dispose(); }
});
it('undoes and redoes a layer change', async () => {
  let authority = applyRequest(createBoard('Project', actor), { id: 'setup', commands: ['a', 'b', 'c'].map(id => ({ type: 'create' as const, object: object(id) })) }, actor.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    editor.arrange(['a'], 'front'); await editor.save();
    expect(authority.order).toEqual(['b', 'c', 'a']);
    await editor.reverse('undo');
    expect(editor.getSnapshot().board.order).toEqual(['a', 'b', 'c']);
    await editor.reverse('redo');
    expect(editor.getSnapshot().board.order).toEqual(['b', 'c', 'a']);
  } finally { editor.dispose(); }
});
it('never saves a layer draft over a stack someone else changed', async () => {
  let authority = applyRequest(createBoard('Project', actor), { id: 'setup', commands: ['a', 'b', 'c'].map(id => ({ type: 'create' as const, object: object(id) })) }, actor.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, actor.id); return clone(authority); });
  try {
    editor.arrange(['a'], 'front');
    authority = applyRequest(authority, { id: 'theirs', commands: [{ type: 'order', order: ['c', 'a', 'b'], expected: authority.orderRevision }] }, actor.id);
    editor.receive(clone(authority)); await editor.save();
    expect(authority.order).toEqual(['c', 'a', 'b']);
    expect(editor.getSnapshot()).toMatchObject({ status: 'error', board: { order: ['b', 'c', 'a'] } });
  } finally { editor.dispose(); }
});
it('keeps a guest out of the board until the host accepts their name, then lets them retry', async () => {
  let authority = initial(), taken = true;
  const editor = new Editor(authority, async request => {
    if (taken) throw new BoardError('Someone on this board already has that name.');
    authority = applyRequest({ ...authority, participants: { ...authority.participants, guest: { id: 'guest', name: 'Collaborator 1', kind: 'human' } } }, request, 'guest'); return clone(authority);
  });
  try {
    await expect(editor.join('guest', 'Host', undefined)).rejects.toThrow('Someone on this board already has that name.');
    expect(editor.getSnapshot().board.participants['guest']).toBeUndefined();
    expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '', conflict: false });
    expect(editor.hasUnsaved()).toBe(false);
    taken = false;
    await editor.join('guest', 'Luis');
    expect(must(editor.getSnapshot().board.participants['guest'], 'editor.getSnapshot().board.participants.guest').name).toBe('Luis');
    expect(must(authority.participants['guest'], 'authority.participants.guest').name).toBe('Luis');
    expect(editor.getSnapshot().status).toBe('saved');
  } finally { editor.dispose(); }
});
it('keeps a guest out when the connection fails during joining, and never saves the name later', async () => {
  let attempts = 0;
  const editor = new Editor(initial(), async () => { attempts++; throw new Error('Connection lost'); });
  try {
    await expect(editor.join('guest', 'Luis')).rejects.toThrow('Connection lost');
    expect(editor.getSnapshot().board.participants['guest']).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(attempts).toBe(1);
  } finally { editor.dispose(); }
});
