import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Board, HistoryEntry } from '../src/domain/board';
import { boardAgents, CornerStore, cornerRuns, parseAgentsHeader, PENDING_MS, type AgentRun, type Pending } from '../src/client/object-runs';
import { create, room, save } from './board-fixtures';
import { object } from './helpers';

const ASK = '@Claude Code Translate this to Spanish and add it as a note in free space beside it';
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A board with a note holding one request, and the two agents on it. */
function asked(text = ASK, objectId = 'note'): Board {
  const board = room();
  board.participants['claude'] = { id: 'claude', kind: 'agent', name: 'Claude Code' };
  board.participants['codex'] = { id: 'codex', kind: 'agent', name: 'Codex' };
  return save(board, [create(object('note')), { type: 'discuss', discussion: { id: 'thread', objectId, message: { id: 'ask', text, mentions: ['claude'], selection: [] } } }]);
}
const none: ReadonlyMap<string, Pending> = new Map();
const memory = () => { const kept = new Map<string, string>(); return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }; };
const run = (patch: Partial<AgentRun> = {}): AgentRun => ({ id: 'ask', agent: 'Claude Code', status: 'active', ...patch });

test('the header lists the agents and runs, and a damaged one lists nothing', () => {
  const value = encodeURIComponent(JSON.stringify({ agents: ['Claude Code', 'Codex'], runs: [{ id: 'ask', agent: 'Codex', status: 'active', activity: 'Reading Plan…' }, { id: 'x', agent: 'Codex', status: 'bogus' }] }));
  expect(parseAgentsHeader(value)).toEqual({ agents: ['Claude Code', 'Codex'], runs: [{ id: 'ask', agent: 'Codex', status: 'active', activity: 'Reading Plan…' }], badges: [] });
  expect(parseAgentsHeader(null)).toEqual({ agents: [], runs: [], badges: [] });
  expect(parseAgentsHeader('%E0%A4%A')).toEqual({ agents: [], runs: [], badges: [] });
  expect(parseAgentsHeader(encodeURIComponent('[1]'))).toEqual({ agents: [], runs: [], badges: [] });
});

test('only agents that are on the board can be picked, in the order the host names them', () => {
  const board = asked();
  expect(boardAgents(board, ['Codex', 'Ghost', 'claude code']).map(actor => actor.name)).toEqual(['Codex', 'Claude Code']);
});

test('a working run shows what the agent is doing, or the option’s own words when it only says it is working', () => {
  const board = asked();
  expect(cornerRuns(board, [run({ activity: 'Reading Launch plan…' })], none, new Set(), 0).get('note')).toEqual({ agent: 'Claude Code', action: 'translate', requestId: 'ask', state: 'working', text: 'Reading Launch plan…' });
  expect(cornerRuns(board, [run({ activity: 'Working…' })], none, new Set(), 0).get('note')?.text).toBe('Translating…');
  expect(cornerRuns(board, [run({ status: 'queued' })], none, new Set(), 0).get('note')?.text).toBe('Waiting…');
});

test('a failed or interrupted run says so, until someone has looked at it', () => {
  const board = asked();
  expect(cornerRuns(board, [run({ status: 'failed' })], none, new Set(), 0).get('note')).toMatchObject({ state: 'failed', text: 'Failed' });
  expect(cornerRuns(board, [run({ status: 'interrupted' })], none, new Set(), 0).get('note')).toMatchObject({ state: 'interrupted', text: 'Interrupted' });
  expect(cornerRuns(board, [run({ status: 'failed' })], none, new Set(['ask']), 0).size).toBe(0);
});

test('a run the button did not start is not shown', () => {
  expect(cornerRuns(asked('@Claude Code please translate this to Spanish'), [run()], none, new Set(), 0).size).toBe(0);
  expect(cornerRuns(asked(ASK), [run({ agent: 'Codex' })], none, new Set(), 0).size).toBe(0);
});

test('a run for a request in the board chat, or in a discussion whose object is gone, is not shown', () => {
  const board = asked();
  expect(cornerRuns({ ...board, objects: [] }, [run()], none, new Set(), 0).size).toBe(0);
  const chat = { ...board, discussions: board.discussions.map(d => ({ ...d, origin: { objectId: null, incarnation: 0, type: 'board' } as const })) };
  expect(cornerRuns(chat, [run()], none, new Set(), 0).size).toBe(0);
});

test('a choice the host has not reported yet shows as starting, for a few seconds at most', () => {
  const board = asked();
  const pending = new Map<string, Pending>([['note', { agent: 'Claude Code', action: 'translate', language: 'Spanish', at: 1000 }]]);
  expect(cornerRuns(board, [], pending, new Set(), 1500).get('note')).toEqual({ agent: 'Claude Code', action: 'translate', state: 'starting', text: 'Translating…' });
  expect(cornerRuns(board, [], pending, new Set(), 1000 + PENDING_MS + 1).size).toBe(0);
});

test('a choice whose message is gone, or already answered, is not starting', () => {
  const board = asked();
  const pending = new Map<string, Pending>([['note', { agent: 'Claude Code', action: 'translate', language: 'Spanish', at: 0 }]]);
  expect(cornerRuns({ ...board, discussions: [] }, [], pending, new Set(), 100).size).toBe(0);
  const result = { id: 'answer', authorId: 'claude', text: 'Done.', mentions: [], createdAt: '2026-01-01T02:00:00.000Z', selection: [] };
  const answered = { ...board, discussions: board.discussions.map(d => ({ ...d, messages: [...d.messages, result] })),
    history: [...board.history, { id: 'answer', taskId: 'ask', revision: 9, actorId: 'claude', timestamp: 'x', kind: 'change', effects: [{ target: 'message', messageId: 'answer' }] } as unknown as HistoryEntry] };
  expect(cornerRuns(answered, [], pending, new Set(), 100).size).toBe(0);
});

test('the host’s report replaces the starting state without a flash of the button between', () => {
  const store = new CornerStore(memory()), board = asked(), seen: string[] = [];
  store.setBoard(board);
  store.subscribe('note', () => seen.push(store.view('note').run?.state ?? 'button'));
  expect(store.begin('note', { agent: 'Claude Code', action: 'translate', language: 'Spanish' })).toBe(true);
  store.setRuns([run()]);
  store.setRuns([]);
  expect(seen).toEqual(['starting', 'working', 'button']);
});

test('a second choice on an object that is starting or working starts nothing', () => {
  const store = new CornerStore(memory());
  store.setBoard(asked());
  expect(store.begin('note', { agent: 'Claude Code', action: 'translate', language: 'Spanish' })).toBe(true);
  expect(store.begin('note', { agent: 'Codex', action: 'explain' })).toBe(false);
  store.setRuns([run()]);
  expect(store.begin('note', { agent: 'Codex', action: 'explain' })).toBe(false);
  store.setRuns([run({ status: 'failed' })]);
  expect(store.begin('note', { agent: 'Codex', action: 'explain' })).toBe(true);
});

test('looking at a failure puts the button back, and the browser remembers it was looked at', () => {
  const kept = memory(), store = new CornerStore(kept);
  store.setBoard(asked()); store.setRuns([run({ status: 'failed' })]);
  expect(store.view('note')).toEqual({ shown: true, run: expect.objectContaining({ state: 'failed' }) });
  store.dismiss('ask');
  expect(store.view('note')).toEqual({ shown: false, run: undefined });
  const reloaded = new CornerStore(kept);
  reloaded.setBoard(asked()); reloaded.setRuns([run({ status: 'failed' })]);
  expect(reloaded.view('note').run).toBeUndefined();
});

test('pointing at an object, selecting it or focusing it shows its button; a multiple selection shows none', () => {
  const store = new CornerStore(memory());
  store.hover('a'); expect(store.view('a').shown).toBe(true);
  store.hover('b'); expect(store.view('b').shown).toBe(true); expect(store.view('a').shown).toBe(false);
  store.hover(null); vi.advanceTimersByTime(300); expect(store.view('b').shown).toBe(false);
  store.select(['a']); expect(store.view('a').shown).toBe(true);
  store.focus('c'); expect(store.view('c').shown).toBe(true);
  store.select(['a', 'c']); expect(store.view('a').shown).toBe(false); expect(store.view('c').shown).toBe(false);
  store.select([]); store.focus(null); expect(store.view('c').shown).toBe(false);
});

test('leaving an object keeps its button for a moment, so the pointer can reach it', () => {
  const store = new CornerStore(memory());
  store.hover('a'); store.hover(null);
  vi.advanceTimersByTime(100); expect(store.view('a').shown).toBe(true);
  store.hover('a'); vi.advanceTimersByTime(400); expect(store.view('a').shown).toBe(true);
});

test('only the objects whose corner changed hear about it', () => {
  const store = new CornerStore(memory()), heard: string[] = [];
  for (const id of ['a', 'b', 'c']) store.subscribe(id, () => heard.push(id));
  store.hover('a'); store.hover('a'); store.hover('b');
  expect(heard).toEqual(['a', 'a', 'b']);
  heard.length = 0;
  store.setBoard(asked()); store.setRuns([]);
  expect(heard).toEqual([]);
});

test('the bar closes when a multiple selection or another object is chosen, and stays for its own object', () => {
  const store = new CornerStore(memory());
  store.select(['a']); store.openFor('a');
  store.select(['a']); expect(store.open).toBe('a');
  store.select(['b']); expect(store.open).toBeNull();
  store.openFor('b'); store.select(['b', 'c']); expect(store.open).toBeNull();
});

test('an open bar keeps its object’s button', () => {
  const store = new CornerStore(memory());
  store.openFor('a'); expect(store.view('a').shown).toBe(true);
  store.openFor(null); expect(store.view('a').shown).toBe(false);
});

test('the last language is remembered in this browser, and forgotten if it is no longer offered', () => {
  const kept = memory(), store = new CornerStore(kept);
  expect(store.lastLanguage(['Spanish', 'French'])).toBeUndefined();
  store.rememberLanguage('French');
  expect(new CornerStore(kept).lastLanguage(['Spanish', 'French'])).toBe('French');
  expect(new CornerStore(kept).lastLanguage(['Spanish'])).toBeUndefined();
});

test('the header names the object each agent’s badge is on, and drops what it cannot read', () => {
  const value = encodeURIComponent(JSON.stringify({ agents: [], badges: [{ agent: 'claude', object: 'note' }, { agent: 'claude' }, null, 'x'] }));
  expect(parseAgentsHeader(value).badges).toEqual([{ agent: 'claude', object: 'note' }]);
  expect(parseAgentsHeader(encodeURIComponent('{"agents":[]}')).badges).toEqual([]);
});

test('only the object a badge leaves and the one it reaches are redrawn', () => {
  const store = new CornerStore(memory()), heard: string[] = [];
  for (const id of ['note', 'plan', 'other']) store.subscribe(`badge:${id}`, () => heard.push(id));
  const tell = (badges: { agent: string; object: string }[]) => store.setAgentInfo({ agents: ['Claude Code', 'Codex'], runs: [], badges });
  tell([{ agent: 'claude', object: 'note' }]);
  expect([store.badgesOn('note'), store.badgesOn('plan'), heard]).toEqual([['claude'], [], ['note']]);
  tell([{ agent: 'claude', object: 'note' }]);
  expect(heard).toEqual(['note']);
  const kept = store.badgesOn('note');
  tell([{ agent: 'claude', object: 'note' }, { agent: 'codex', object: 'plan' }]);
  expect(store.badgesOn('note')).toBe(kept);
  expect(heard).toEqual(['note', 'plan']);
  tell([{ agent: 'claude', object: 'plan' }, { agent: 'codex', object: 'plan' }]);
  expect(store.badgesOn('plan')).toEqual(['claude', 'codex']);
  expect(heard).toEqual(['note', 'plan', 'note', 'plan']);
  tell([]);
  expect([store.badgesOn('note'), store.badgesOn('plan'), heard.slice(4)]).toEqual([[], [], ['plan']]);
});

test('the agents at work are the ones with an active run, told only when that changes', () => {
  const store = new CornerStore(memory());
  const told = vi.fn();
  store.subscribe('working', told);

  store.setRuns([run({ id: 'a', agent: 'Codex', status: 'queued' }), run({ id: 'b', status: 'failed' })]);
  expect(store.working).toEqual([]);
  expect(told).not.toHaveBeenCalled();

  store.setRuns([run({ id: 'a', agent: 'Codex' }), run({ id: 'c', agent: 'Codex' }), run({ id: 'd' })]);
  expect(store.working).toEqual(['Codex', 'Claude Code']);
  store.setRuns([run({ id: 'a', agent: 'Codex', activity: 'Reading Plan…' }), run({ id: 'd' })]);
  expect(told).toHaveBeenCalledTimes(1);

  store.setRuns([]);
  expect(store.working).toEqual([]);
  expect(told).toHaveBeenCalledTimes(2);
});
