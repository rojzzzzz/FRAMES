import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { commit, field, fresh, parseSnapshot, propose, read, releaseTask, serializeSnapshot, startTask, undoTask, type Actor, type Snapshot, type Target } from '../src/collaboration';
import { parseBoard } from '../src/document';

const board = parseBoard(readFileSync(new URL('../public/fixtures/board.json', import.meta.url), 'utf8'));
const alice: Actor = { id: 'alice', name: 'Alice', kind: 'human' };
const bob: Actor = { id: 'bob', name: 'Bob', kind: 'human' };
const agent: Actor = { id: 'synthetic-agent', name: 'Test agent', kind: 'agent' };
let counter = 0;
const edit = (s: Snapshot, t: Target, value: unknown, actor = alice) => commit(s, actor, [propose(s, t, { exists: true, value })], { id: `edit-${++counter}` }).state;
const text = field('note-question', 'data', 'text');
const value = (s: Snapshot, t = text) => read(s, t).value;
const started = () => startTask(fresh(board), 'task-1', 'start-1', alice);

describe('authoritative collaboration and selective task history', () => {
  it('accepts independent concurrent fields but explicitly rejects a stale same-field write', () => {
    const s = fresh(board);
    const stale = propose(s, text, { exists: true, value: 'stale agent content' });
    const independent = propose(s, field('note-question', 'position'), { exists: true, value: { x: 42, y: 75 } });
    let next = edit(s, text, 'new human text');
    next = commit(next, bob, [independent], { id: 'independent' }).state;
    const result = commit(next, agent, [stale], { id: 'stale' });
    expect(value(result.state)).toBe('new human text');
    expect(value(result.state, field('note-question', 'position'))).toEqual({ x: 42, y: 75 });
    expect(result.entry.changes).toHaveLength(0);
    expect(result.entry.conflicts[0]).toMatchObject({ current: { value: 'new human text' }, proposed: { value: 'stale agent content' } });
  });
  it('releases delayed work with visible conflicts, then reverses safe task fields only', () => {
    let s = started();
    s = edit(s, text, 'Human owns this note', bob);
    s = edit(s, field('document-findings', 'data', 'text'), '# Human document', alice);
    s = edit(s, field('shape-answer', 'position'), { x: 370, y: 95 }, bob);
    s = releaseTask(s, 'task-1', 'release-1');
    expect(value(s)).toBe('Human owns this note');
    expect(s.history.at(-1)?.conflicts).toHaveLength(1);
    expect(value(s, field('shape-answer', 'data', 'title'))).toBe('Verified approach');
    s = undoTask(s, 'task-1', alice, 'undo-1');
    expect(value(s)).toBe('Human owns this note');
    expect(value(s, field('document-findings', 'data', 'text'))).toBe('# Human document');
    expect(value(s, field('shape-answer', 'data', 'text'))).toBe(board.nodes[2].data.text);
    expect(value(s, field('shape-answer', 'data', 'title'))).toBe('Approach');
    expect(value(s, field('shape-answer', 'position'))).toEqual({ x: 370, y: 95 });
    expect(read(s, field('task-1-result')).exists).toBe(false);
    expect(s.tasks[0].status).toBe('partial');
    expect(s.history.at(-1)?.conflicts[0].reason).toContain('Later work is retained');
    expect(s.history.at(-1)?.actor).toEqual(alice);
    expect(s.tasks[0].requestedBy).toEqual(alice);
    expect(s.board.extensions).toEqual(board.extensions);
    expect(s.board.assets).toEqual(board.assets);
  });
  it('undoes a task completely and cancels its unreleased delayed phase', () => {
    const undone = undoTask(started(), 'task-1', alice, 'undo-early');
    expect(undone.board).toEqual(board);
    expect(undone.tasks[0]).toMatchObject({ status: 'undone', pending: [] });
    expect(() => releaseTask(undone, 'task-1', 'late')).toThrow();
    expect(undoTask(undone, 'task-1', alice, 'undo-again')).toEqual(undone);
  });
  it('can undo an older task without reversing a different task', () => {
    const one = started();
    const two = startTask(one, 'task-2', 'start-2', bob);
    const undone = undoTask(two, 'task-1', alice, 'undo-nonlatest');
    expect(read(undone, field('task-1-result')).exists).toBe(false);
    expect(read(undone, field('task-2-result')).exists).toBe(true);
    expect(value(undone)).toBe(value(two));
    expect(undone.tasks[0].status).toBe('partial');
    expect(undone.tasks[1]).toEqual(two.tasks[1]);
  });
  it('protects a human-modified task-created object', () => {
    let s = edit(started(), field('task-1-result', 'data', 'text'), 'Human expanded this result', bob);
    s = undoTask(s, 'task-1', alice, 'undo-modified-create');
    expect(value(s, field('task-1-result', 'data', 'text'))).toBe('Human expanded this result');
    expect(s.tasks[0].status).toBe('partial');
  });
  it('retains a task-created object referenced by a later human connector', () => {
    let s = started();
    const edge = { kind: 'edge', id: 'human-edge', path: [] } as Target;
    s = edit(s, edge, { id: edge.id, source: 'task-1-result', target: 'shape-answer' }, bob);
    s = undoTask(s, 'task-1', alice, 'undo-referenced-create');
    expect(read(s, field('task-1-result')).exists).toBe(true);
    expect(read(s, edge).exists).toBe(true);
    expect(s.history.at(-1)?.conflicts[0].reason).toContain('reference');
  });
  it('uses revision ownership rather than equal text to avoid ABA data loss', () => {
    let s = started();
    const agentText = value(s);
    s = edit(s, text, 'human intermediate', bob);
    s = edit(s, text, agentText, bob);
    const stale = s.tasks[0].pending;
    s = releaseTask(s, 'task-1', 'release-aba');
    expect(s.history.at(-1)?.conflicts).toHaveLength(1);
    s = undoTask(s, 'task-1', alice, 'undo-aba');
    expect(value(s)).toBe(agentText);
    expect(s.tasks[0].status).toBe('partial');
    expect(stale[0].expected).toBe(1);
  });
  it('reverses repeated same-task writes but stops at an intervening human write', () => {
    let s = started();
    s = commit(s, agent, [propose(s, text, { exists: true, value: 'second agent write' })], { id: 'agent-second', taskId: 'task-1', kind: 'release' }).state;
    expect(undoTask(s, 'task-1', alice, 'undo-chain').board).toEqual(board);
    let mixed = edit(started(), text, 'human middle', bob);
    mixed = commit(mixed, agent, [propose(mixed, text, { exists: true, value: 'agent after human' })], { id: 'agent-after-human', taskId: 'task-1', kind: 'release' }).state;
    mixed = undoTask(mixed, 'task-1', alice, 'undo-mixed');
    expect(value(mixed)).toBe('human middle');
    expect(mixed.tasks[0].status).toBe('partial');
  });
  it('does not edit a different incarnation with a reused identity', () => {
    let s = started();
    const target = field('document-findings', 'data', 'text');
    s = commit(s, agent, [propose(s, target, { exists: true, value: '# Agent doc' })], { id: 'agent-doc', taskId: 'task-1', kind: 'release' }).state;
    const stale = propose(s, target, { exists: true, value: '# Stale write' });
    s = commit(s, bob, [propose(s, field('document-findings'), { exists: false })], { id: 'remove-doc' }).state;
    s = edit(s, field('document-findings'), { ...board.nodes[4], data: { title: 'Human replacement', text: '# New identity' } }, bob);
    const rejected = commit(s, agent, [stale], { id: 'write-dead-incarnation' });
    expect(rejected.entry.conflicts).toHaveLength(1);
    s = undoTask(rejected.state, 'task-1', alice, 'undo-old-incarnation');
    expect(value(s, target)).toBe('# New identity');
  });
  it('reopens attributed history and clocks, then still detects stale work and safely undoes', () => {
    let s = edit(started(), text, 'Human wins', bob);
    const reopened = parseSnapshot(serializeSnapshot(s));
    expect(reopened).toEqual(s);
    s = releaseTask(reopened, 'task-1', 'release-after-open');
    s = undoTask(parseSnapshot(serializeSnapshot(s)), 'task-1', alice, 'undo-after-open');
    expect(value(s)).toBe('Human wins');
    expect(parseSnapshot(serializeSnapshot(s))).toEqual(s);
  });
  it('rejects forged history/clocks and overlapping or unsafe field paths', () => {
    const s = started();
    for (const corrupt of [
      (n: any) => n.version = 2,
      (n: any) => n.board.nodes[1].data.text = 'not in history',
      (n: any) => n.versions = {},
      (n: any) => n.history[0].changes[0].before.value = 'forged',
      (n: any) => n.tasks = []
    ]) { const damaged = structuredClone(s); corrupt(damaged); expect(() => parseSnapshot(JSON.stringify(damaged))).toThrow(); }
    for (const path of [['data'], ['data', '__proto__'], ['position', 'x'], ['style', 'width']]) {
      expect(() => commit(s, alice, [propose(s, field('note-question', ...path), { exists: true, value: {} })], { id: `invalid-${counter++}` })).toThrow();
    }
  });
});
