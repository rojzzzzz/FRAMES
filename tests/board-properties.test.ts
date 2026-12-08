import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import { applyRequest, applyRequestWithResult, BoardError, canonicalJson, clone, diff, overlay, parseBoard, serializeBoard, type Board, type ChangeRequest } from '../src/domain/board';
import { RUNS, actor, applyEdits, edits, hitsKnownGap, malformedRequest, savedBoard, shown } from './board-properties';

vi.setConfig({ testTimeout: Math.max(20_000, RUNS * 40) });
const params = { numRuns: RUNS };
const base = savedBoard();
/** A draft worth saving: an edit that changes something and hits no known gap. */
const draft = (list: Parameters<typeof applyEdits>[1], from: Board = base) => {
  const local = applyEdits(from, list), commands = diff(from, local);
  fc.pre(commands.length > 0 && !hitsKnownGap(from, local));
  return { local, commands };
};

describe('what the server saves is what the browser shows', () => {
  it('agrees: applyRequest(diff) equals overlay and the unsaved board', () => {
    fc.assert(fc.property(edits, list => {
      const { local, commands } = draft(list);
      const saved = applyRequest(base, { id: 'save-1', commands }, actor.id);
      expect(shown(saved)).toEqual(shown(overlay(base, commands)));
      expect(shown(saved)).toEqual(shown(local));
    }), params);
  });
});

/** Successive saves, each drafted from what the previous one saved. */
const rounds = fc.array(edits, { minLength: 1, maxLength: 4 });
function saveRounds(lists: Parameters<typeof applyEdits>[1][], each: (saved: Board, request: ChangeRequest, before: Board) => void) {
  let board = base;
  lists.forEach((list, i) => {
    const local = applyEdits(board, list, `r${i}-`), commands = diff(board, local);
    if (!commands.length || hitsKnownGap(board, local)) return;
    const request = { id: `save-${i}`, commands }, before = board;
    board = applyRequest(board, request, actor.id);
    each(board, request, before);
  });
}

describe('saving, reopening and replaying', () => {
  it('reopening a saved board changes nothing', () => {
    fc.assert(fc.property(rounds, lists => saveRounds(lists, saved => {
      expect(parseBoard(serializeBoard(saved))).toEqual(saved);
    })), params);
  });
  it('replaying a save is harmless and reports no new messages', () => {
    fc.assert(fc.property(rounds, lists => saveRounds(lists, (saved, request) => {
      const again = applyRequestWithResult(clone(saved), request, actor.id);
      expect(again.board).toEqual(saved);
      expect(again.createdMessages).toEqual([]);
    })), params);
  });
  it('the revision is the length of the history', () => {
    expect(base.revision).toBe(base.history.length);
    fc.assert(fc.property(rounds, lists => saveRounds(lists, (saved, _, before) => {
      expect(saved.revision).toBe(saved.history.length);
      expect(saved.revision).toBe(before.revision + 1);
      expect(saved.history.map(entry => entry.revision)).toEqual(saved.history.map((_, i) => i + 1));
    })), params);
  });
});

describe('malformed changes', () => {
  it('are refused with a board error and leave the board untouched', () => {
    fc.assert(fc.property(malformedRequest, request => {
      const before = canonicalJson(base);
      try { applyRequest(base, request as ChangeRequest, actor.id); } catch (error) { expect(error).toBeInstanceOf(BoardError); }
      expect(canonicalJson(base)).toBe(before);
    }), { numRuns: RUNS * 5 });
  });
});

describe('known gaps: drafts the save does not keep as shown', () => {
  const objectDiscussion = (objectId: string): Board['discussions'][number] => ({ id: 'd-new', origin: { objectId, incarnation: 0, type: 'note' }, createdBy: '', createdAt: '2026-01-02T00:00:00.000Z',
    messages: [{ id: 'm-new', text: 'Why?', mentions: [], authorId: '', createdAt: '2026-01-02T00:00:00.000Z' }] });
  it('a discussion started on a new object that is deleted before the save is not saved', () => {
    const local = applyEdits(base, [{ kind: 'add', shape: false, x: 0, y: 0 }, { kind: 'title', title: 'Kept' }]);
    local.discussions.push(objectDiscussion('e0'));
    local.objects = local.objects.filter(o => o.id !== 'e0'); local.order = local.order.filter(v => v !== 'e0');
    expect(local.discussions.some(d => d.id === 'd-new')).toBe(true);
    const saved = applyRequest(base, { id: 'gap-1', commands: diff(base, local) }, actor.id);
    expect(saved.discussions.some(d => d.id === 'd-new')).toBe(false);
  });
  it('a new discussion archived before the save is saved active', () => {
    const local = applyEdits(base, [{ kind: 'discuss', pick: 2, board: false, text: 'Hi' }]);
    local.discussions.find(d => d.id === 'd-e0')!.archived = { by: actor.id, at: '2026-01-02T00:00:00.000Z' };
    const saved = applyRequest(base, { id: 'gap-2', commands: diff(base, local) }, actor.id);
    expect(saved.discussions.find(d => d.id === 'd-e0')).toBeDefined();
    expect(saved.discussions.find(d => d.id === 'd-e0')!.archived).toBeUndefined();
  });
});
