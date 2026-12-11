import { namesOf } from '../src/domain/participants';
import { describe, it, expect } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ProjectStore } from '../src/server/store';
import { ICONS } from '../src/domain/participant-icons';
import { must, cleanup, object, project  } from './helpers';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, parseBoard, serializeBoard, type Board, type ChangeRequest } from '../src/domain/board';

const setIcon = (board: Board, participantId: string, icon: unknown, actorId = participantId) =>
  applyRequest(board, { id: crypto.randomUUID(), commands: [{ type: 'icon', participantId, icon } as never] }, actorId, '2026-12-04T10:05:00.000Z');
function initial(): Board {
  const board = createBoard('Project', { id: 'host', name: 'Host', kind: 'human', icon: 'stamps/star' }, '2026-12-04T10:00:00.000Z');
  board.participants['guest'] = { id: 'guest', name: 'Ana', kind: 'human', icon: 'stamps/bolt' };
  return board;
}

describe('participant icons', () => {
  it('lets a participant change their own icon, saved with the board and recorded in history', () => {
    const board = setIcon(initial(), 'guest', 'faces/wink');
    expect(must(board.participants['guest'], 'board.participants.guest').icon).toBe('faces/wink');
    expect(board.history.at(-1)).toMatchObject({ actorId: 'guest', effects: [{ target: 'participant', participantId: 'guest', field: 'icon', before: { exists: true, value: 'stamps/bolt' }, after: { exists: true, value: 'faces/wink' } }] });
    expect(parseBoard(serializeBoard(board))).toEqual(board);
    expect(namesOf(board, 'guest')).toEqual(['Ana']);
  });
  it('rejects an icon someone else holds, an unknown icon, or changing someone else\'s icon', () => {
    const board = initial();
    expect(() => setIcon(board, 'guest', 'stamps/star')).toThrow('Someone on this board already has that icon.');
    expect(() => setIcon(board, 'guest', 'stamps/nope')).toThrow('Choose one of the board icons.');
    expect(() => setIcon(board, 'host', 'faces/wink', 'guest')).toThrow('your own icon');
  });
});

describe('icons on the host', () => {
  const note = (id: string) => ({ id, commands: [{ type: 'create' as const, object: object(id) }] });
  it('gives the host and each newcomer the first free icon, and keeps them across restarts', async () => {
    const folder = await project('Icons ');
    try {
      const store = await ProjectStore.open(folder);
      expect(must(store.read().participants[store.ownerId], 'store.read().participants[store.ownerId]').icon).toBe('stamps/star');
      await store.change(note('a'), 'guest-1');
      await store.change({ id: 'pick', commands: [{ type: 'icon', participantId: 'guest-1', icon: 'stamps/comet' }] }, 'guest-1');
      await store.change(note('b'), 'guest-2');
      expect(must(store.read().participants['guest-2'], 'store.read().participants[\'guest-2\']').icon).toBe('stamps/bolt');
      const reopened = (await ProjectStore.open(folder)).read();
      expect(Object.values(reopened.participants).map(p => p.icon)).toEqual(['stamps/star', 'stamps/comet', 'stamps/bolt']);
    } finally { await cleanup(folder); }
  });
  it('gives participants of boards saved before icons existed their icons when the board opens', async () => {
    const folder = await project('Old icons ');
    try {
      const store = await ProjectStore.open(folder);
      await store.change(note('a'), 'guest');
      const file = join(folder, '.frames', 'board.json'), saved = JSON.parse(await readFile(file, 'utf8'));
      for (const actor of Object.values(saved.participants) as { icon?: string }[]) delete actor.icon;
      await writeFile(file, JSON.stringify(saved));
      await ProjectStore.open(folder);
      const stored = JSON.parse(await readFile(file, 'utf8'));
      expect(Object.values(stored.participants).map(p => (p as { icon?: string }).icon)).toEqual(['stamps/star', 'stamps/bolt']);
    } finally { await cleanup(folder); }
  });
  it('keeps an icon this version does not know when the board opens', async () => {
    const folder = await project('Unknown icon ');
    try {
      const store = await ProjectStore.open(folder);
      await store.change(note('a'), 'guest');
      const file = join(folder, '.frames', 'board.json'), saved = JSON.parse(await readFile(file, 'utf8'));
      saved.participants.guest.icon = 'newpack/rocket';
      const text = JSON.stringify(saved);
      await writeFile(file, text);
      const reopened = await ProjectStore.open(folder);
      expect(must(reopened.read().participants['guest'], 'reopened.read().participants.guest').icon).toBe('newpack/rocket');
      expect(await readFile(file, 'utf8')).toBe(text);
    } finally { await cleanup(folder); }
  });
  it('says it could not save, not that the file is invalid, when an old board cannot be written', async () => {
    const folder = await project('Read only ');
    try {
      const store = await ProjectStore.open(folder);
      await store.change(note('a'), 'guest');
      const file = join(folder, '.frames', 'board.json'), saved = JSON.parse(await readFile(file, 'utf8'));
      for (const actor of Object.values(saved.participants) as { icon?: string }[]) delete actor.icon;
      await writeFile(file, JSON.stringify(saved));
      const failing = async () => { throw new Error('EACCES: permission denied'); };
      const error = await ProjectStore.open(folder, failing).then(() => undefined, e => e as Error);
      expect(error?.message).toMatch(/could not save/i);
      expect(error?.message).not.toMatch(/restore a valid/i);
    } finally { await cleanup(folder); }
  });
  it('lets newcomers join without an icon once every icon is taken', async () => {
    const folder = await project('Full icons ');
    try {
      const store = await ProjectStore.open(folder);
      for (let i = 1; i < ICONS.length; i++) await store.change(note(`n${i}`), `guest-${i}`);
      expect(new Set(Object.values(store.read().participants).map(p => p.icon)).size).toBe(ICONS.length);
      await store.change(note('last'), 'late');
      expect(must(store.read().participants['late'], 'store.read().participants.late').icon).toBeUndefined();
      await expect(store.change({ id: 'steal', commands: [{ type: 'icon', participantId: 'late', icon: 'faces/shy' }] }, 'late')).rejects.toThrow('already has that icon');
    } finally { await cleanup(folder); }
  });
});

describe('choosing an icon in the editor', () => {
  const editorFor = (store: ProjectStore, participantId: string) => new Editor(store.read(), async request => (await store.change(request, participantId)).board);
  it('shows the new icon at once and saves it through the normal save', async () => {
    let authority = initial();
    const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
    try {
      editor.setIcon('guest', 'faces/tongue');
      expect(must(editor.getSnapshot().board.participants['guest'], 'editor.getSnapshot().board.participants.guest').icon).toBe('faces/tongue');
      await editor.save();
      expect(must(authority.participants['guest'], 'authority.participants.guest').icon).toBe('faces/tongue');
    } finally { editor.dispose(); }
  });
  it('drops a draft icon someone else saved first, so other edits still save', () => {
    let authority = initial();
    const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, 'guest'); return clone(authority); });
    try {
      editor.setIcon('guest', 'faces/tongue');
      authority = setIcon(authority, 'host', 'faces/tongue');
      expect(editor.receive(clone(authority))).toBe(true);
      expect(must(editor.getSnapshot().board.participants['guest'], 'editor.getSnapshot().board.participants.guest').icon).toBe('stamps/bolt');
      expect(editor.hasUnsaved()).toBe(false);
    } finally { editor.dispose(); }
  });
  it('joins a newcomer with their name and chosen icon in one save', async () => {
    const folder = await project('Join ');
    try {
      const store = await ProjectStore.open(folder);
      const requests: ChangeRequest[] = [];
      const editor = new Editor(store.read(), async request => { requests.push(request); return (await store.change(request, 'newcomer')).board; });
      try {
        await editor.join('newcomer', 'Luis', 'faces/shy');
        expect(requests).toHaveLength(1);
        expect(store.read().participants['newcomer']).toMatchObject({ name: 'Luis', icon: 'faces/shy', kind: 'human' });
      } finally { editor.dispose(); }
    } finally { await cleanup(folder); }
  });
  it('joins a newcomer with a free icon when someone takes theirs first', async () => {
    const folder = await project('Join race ');
    try {
      const store = await ProjectStore.open(folder);
      const editor = editorFor(store, 'late');
      try {
        await editorFor(store, 'early').join('early', 'Ana', 'stamps/bolt');
        await editor.join('late', 'Luis', 'stamps/bolt');
        expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
        expect(store.read().participants['late']).toMatchObject({ name: 'Luis', icon: 'stamps/spiral' });
        expect(must(store.read().participants['early'], 'store.read().participants.early').icon).toBe('stamps/bolt');
        expect(must(editor.getSnapshot().board.participants['late'], 'editor.getSnapshot().board.participants.late').icon).toBe('stamps/spiral');
      } finally { editor.dispose(); }
    } finally { await cleanup(folder); }
  });
  it.each([['a new name and', 'Lucía'], ['only', 'Luis']])('keeps a participant\'s icon, without an error, when they save %s an icon someone takes first', async (_, name) => {
    const folder = await project('Profile race ');
    try {
      const store = await ProjectStore.open(folder);
      const editor = editorFor(store, 'late');
      try {
        await editor.join('late', 'Luis', 'faces/wink');
        await editorFor(store, 'early').join('early', 'Ana', 'faces/shy');
        await editor.join('late', name, 'faces/shy');
        expect(editor.getSnapshot()).toMatchObject({ status: 'saved', error: '' });
        expect(editor.canUndo).toBe(false);
        expect(store.read().participants['late']).toMatchObject({ name, icon: 'faces/wink' });
        expect(editor.getSnapshot().board.participants['late']).toMatchObject({ name, icon: 'faces/wink' });
        expect(editor.hasUnsaved()).toBe(false);
      } finally { editor.dispose(); }
    } finally { await cleanup(folder); }
  });
});
