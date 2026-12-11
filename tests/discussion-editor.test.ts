import { it, expect } from 'vitest';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, type Board } from '../src/domain/board';
import { must, object  } from './helpers';

const host = { id: 'host', name: 'Host', kind: 'human' as const };
function initial(): Board {
  const board = createBoard('Project', host);
  board.participants['guest'] = { id: 'guest', name: 'Collaborator 1', kind: 'human' };
  board.participants['other'] = { id: 'other', name: 'Collaborator 10', kind: 'human' };
  return applyRequest(board, { id: 'initial', commands: [{ type: 'create', object: object('note') }] }, host.id);
}
const texts = (board: Board) => board.discussions.flatMap(d => d.messages.map(m => m.text));

it('saves a new discussion and its replies through the normal save, resolving @mentions to participants', async () => {
  let authority = initial();
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
  try {
    const id = editor.discuss('note', 'Can @Collaborator 10 and @Host look?');
    expect(editor.getSnapshot().status).toBe('unsaved');
    await editor.save();
    editor.reply(id, 'Thanks @Collaborator 1');
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(authority.discussions).toMatchObject([{ id, origin: { objectId: 'note' }, createdBy: 'guest', messages: [
      { text: 'Can @Collaborator 10 and @Host look?', mentions: ['other', 'host'], authorId: 'guest' },
      { text: 'Thanks @Collaborator 1', mentions: ['guest'], authorId: 'guest' },
    ] }]);
  } finally { editor.dispose(); }
});

it('shows a reply from another participant while its own reply is still a draft, then saves both', async () => {
  let authority = initial();
  authority = applyRequest(authority, { id: 'start', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text: 'Start', mentions: [] } } }] }, host.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
  try {
    editor.reply('thread', 'Draft reply');
    authority = applyRequest(authority, { id: 'remote', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'm2', text: 'Remote reply', mentions: [] } }] }, host.id);
    expect(editor.receive(clone(authority))).toBe(true);
    expect(texts(editor.getSnapshot().board)).toEqual(['Start', 'Remote reply', 'Draft reply']);
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(texts(authority)).toEqual(['Start', 'Remote reply', 'Draft reply']);
  } finally { editor.dispose(); }
});

it('keeps a discussion whose object is removed before the discussion is saved', async () => {
  let authority = initial();
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
  try {
    editor.discuss('note', 'Why remove this?');
    editor.remove('note');
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(authority.objects).toEqual([]);
    expect(texts(authority)).toEqual(['Why remove this?']);
  } finally { editor.dispose(); }
});

it('archives, restores and deletes an object conversation through the normal save, and a new message restores it', async () => {
  let authority = applyRequest(initial(), { id: 'start', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text: 'Start', mentions: [] } } }] }, host.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
  try {
    editor.archive('note', true);
    expect(must(editor.getSnapshot().board.discussions[0], 'editor.getSnapshot().board.discussions[0]').archived).toBeDefined();
    await editor.save();
    expect(must(authority.discussions[0], 'authority.discussions[0]').archived).toMatchObject({ by: 'guest' });
    editor.post('note', 'Picking this up again');
    await editor.save();
    expect(must(authority.discussions[0], 'authority.discussions[0]').archived).toBeUndefined();
    expect(texts(authority)).toEqual(['Start', 'Picking this up again']);
    editor.deleteDiscussion('note');
    expect(editor.getSnapshot().board.discussions).toEqual([]);
    await editor.save();
    expect(editor.getSnapshot().status).toBe('saved');
    expect(authority.discussions).toEqual([]);
  } finally { editor.dispose(); }
});

it('keeps its own archive when another participant replies meanwhile, and shows when someone deletes the conversation', async () => {
  let authority = applyRequest(initial(), { id: 'start', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'm1', text: 'Start', mentions: [] } } }] }, host.id);
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
  try {
    editor.archive('note', true);
    authority = applyRequest(authority, { id: 'remote', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'm2', text: 'Remote reply', mentions: [] } }] }, host.id);
    expect(editor.receive(clone(authority))).toBe(true);
    await editor.save();
    expect(authority.discussions[0]).toMatchObject({ archived: { by: 'guest' }, messages: [{ id: 'm1' }, { id: 'm2' }] });
    authority = applyRequest(authority, { id: 'forget', commands: [{ type: 'delete-discussion', discussionId: 'thread' }] }, host.id);
    expect(editor.receive(clone(authority))).toBe(true);
    expect(editor.getSnapshot().board.discussions).toEqual([]);
    expect(editor.getSnapshot().status).toBe('saved');
  } finally { editor.dispose(); }
});
