import { expect, it } from 'vitest';
import { Editor } from '../src/client/editor';
import { agentReviews } from '../src/domain/agent-review';
import { applyRequest, clone, createBoard, type Board } from '../src/domain/board';
import { must, object  } from './helpers';

const human = { id: 'host-1', name: 'Host', kind: 'human' as const };
const agent = { id: 'agent-1', name: 'Claude', kind: 'agent' as const };
function conflicted(): Board {
  let board = createBoard('Conflicts', human);
  board.participants[agent.id] = agent;
  board = applyRequest(board, { id: 'create', commands: [{ type: 'create', object: object('note') }, { type: 'create', object: object('other') }] }, human.id);
  board = applyRequest(board, { id: 'human-edit', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Human title', expected: 1, incarnation: 1 }] }, human.id);
  return applyRequest(board, { id: 'late-agent', taskId: 'task-1', commands: [] }, agent.id, undefined, {
    basedOn: 1, conflicts: [{ id: 'note', field: 'text', basedOn: 1, changedAt: 2, current: 'Human title', proposed: 'Agent title', reason: 'changed' }],
    agentReceipt: { fingerprint: 'f', result: {} },
  });
}

it('applies an agent proposal and keeps the collaborator’s unsaved work on other objects', async () => {
  let authority = conflicted();
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, human.id); return clone(authority); });
  try {
    editor.beginGesture(); editor.update('other', 'text', 'Draft elsewhere');
    await editor.resolve(must(agentReviews(editor.getSnapshot().board).filter(review => review.sourceTaskId === 'task-1')[0], 'agentReviews(editor.getSnapshot().board).filter(review => review.sourceTaskId === \'task-1\')[0]'), 'apply');
    const board = editor.getSnapshot().board;
    expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Agent title');
    expect(board.objects.map(o => o.content.text)).toEqual(['Agent title', 'Draft elsewhere']);
    expect(must(agentReviews(board).filter(review => review.sourceTaskId === 'task-1')[0], 'agentReviews(board).filter(review => review.sourceTaskId === \'task-1\')[0]').decision).toMatchObject({ choice: 'apply', by: human.id });
  } finally { editor.dispose(); }
});

it('refuses a decision made against an outdated value and leaves the board editable', async () => {
  let authority = conflicted();
  const editor = new Editor(authority, async request => { authority = applyRequest(authority, request, human.id); return clone(authority); });
  const seen = must(agentReviews(authority).filter(review => review.sourceTaskId === 'task-1')[0], 'agentReviews(authority).filter(review => review.sourceTaskId === \'task-1\')[0]');
  authority = applyRequest(authority, { id: 'again', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'Newest', expected: 2, incarnation: 1 }] }, 'host-1');
  try {
    await expect(editor.resolve(seen, 'keep')).rejects.toThrow('changed again');
    expect(editor.getSnapshot()).toMatchObject({ conflict: false, status: 'saved' });
    editor.update('other', 'text', 'Still editable'); await editor.save();
    expect(must(authority.objects[1], 'authority.objects[1]').content.text).toBe('Still editable');
  } finally { editor.dispose(); }
});

it('preserves a draft without autosaving it over the agent proposal it just applied', async () => {
  let authority = conflicted();
  const editor = new Editor(authority, async request => {
    authority = applyRequest(authority, request, human.id);
    return clone(authority);
  });
  try {
    const seen = must(agentReviews(authority).filter(review => review.sourceTaskId === 'task-1')[0], 'agentReviews(authority).filter(review => review.sourceTaskId === \'task-1\')[0]');
    editor.update('note', 'text', 'My new draft');
    await editor.resolve(seen, 'apply');
    await editor.save();
    expect(must(authority.objects[0], 'authority.objects[0]').content.text).toBe('Agent title');
    expect(editor.getSnapshot()).toMatchObject({ conflict: true, status: 'error' });
    expect(must(editor.getSnapshot().board.objects[0], 'editor.getSnapshot().board.objects[0]').content.text).toBe('My new draft');
  } finally { editor.dispose(); }
});
