import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard } from '../src/domain/board';
import { object } from './helpers';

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
    expect(editor.getSnapshot().status).toBe('saved'); expect(authority.objects[0].content.text).toBe('typed while saving'); expect(authority.objects[0].geometry.rotation).toBe(35); expect(count).toBe(2);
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
    expect(editor.getSnapshot().status).toBe('error'); expect(editor.getSnapshot().board.objects[0].content.text).toBe('kept locally');
    await editor.save(); expect(editor.getSnapshot().status).toBe('saved'); expect(ids[0]).toBe(ids[1]); expect(authority.revision).toBe(2);
  } finally { editor.dispose(); }
});
