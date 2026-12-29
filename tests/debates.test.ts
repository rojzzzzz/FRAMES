import { afterEach, expect, test, vi } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { done, jokeScript, player, seriousScript, type Script, type Seen } from './debate-fakes';
import type { DebatePayload } from '../src/server/debate-prompt';
import { MAX_AGENT_HOPS } from '../src/domain/agent-mentions';
import { agentSecret } from '../src/server/agent-secret';
import { ProjectStore, writeAtomic } from '../src/server/store';
import type { Board } from '../src/domain/board';
import type { DebateView } from '../src/domain/debate';
import { FRAME } from '../src/domain/debate-layout';
import { composeTurn } from '../src/server/debate-board';
import type { Debate } from '../src/domain/debate';
import { hostHeaders, cleanup, object, project } from './helpers';
import { cpSync, readFileSync, readdirSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createBoardServer } from '../src/server/http';
import { exportProject, importArchive } from '../src/server/archive';
import { collect, entriesOf, rebuilt, zipOf } from './archive-helpers';
import { serializeBoard } from '../src/domain/board';

const opened: { folder: string; store: ProjectStore }[] = [];
afterEach(async () => { for (const { folder, store } of opened.splice(0)) { await store.idle(); await cleanup(folder); } });

async function setup(adapters: Record<string, AgentAdapter>, writer = writeAtomic) {
  const folder = await project('Debates ');
  const store = await ProjectStore.open(folder, writer);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('requests'), content: { text: 'Customer requests' } } }, { type: 'create', object: { ...object('tests'), content: { text: 'Test results' } } }] });
  opened.push({ folder, store });
  const sessions = new AgentSessions(store, connectAgents(adapters));
  await sessions.connect();
  const id = (name: string) => Object.values(store.read().participants).find(actor => actor.name === name)!.id;
  let count = 0;
  /** A person saves a message the way the browser does, and the host sees the saved change. */
  const say = async (text: string, by = 'browser-asker') => {
    const messageId = `message-${++count}`, started = store.read().discussions.some(item => item.id === 'thread');
    const mentions = Object.values(store.read().participants).filter(actor => text.includes('@' + actor.name)).map(actor => actor.id);
    const saved = await store.change({ id: `save-${count}`, commands: [started
      ? { type: 'reply', discussionId: 'thread', message: { id: messageId, text, mentions } }
      : { type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: messageId, text, mentions } } }] }, by);
    await sessions.dispatchMentions(saved.createdMessages);
    return messageId;
  };
  return { folder, store, sessions, id, say };
}
const inSection = (board: Board) => board.objects.filter(item => item.parent !== null && item.parent !== undefined);
const overlaps = (a: Board['objects'][number], b: Board['objects'][number]) => a.geometry.x < b.geometry.x + b.geometry.width && b.geometry.x < a.geometry.x + a.geometry.width && a.geometry.y < b.geometry.y + b.geometry.height && b.geometry.y < a.geometry.y + a.geometry.height;
const askerOf = (store: ProjectStore) => store.read().discussions[0]!.messages[0]!.authorId;

test('a changed vote counts only if FRAMES can save it', async () => {
  const { folder, store, sessions, say } = await setup({ Codex: player('Codex', [], jokeScript) });
  const debate = await say('@Codex debate joke, the egg or the chicken?');
  await sessions.idle();
  const asker = askerOf(store), records = join(folder, '.frames', 'debates');
  expect(await sessions.debates.vote(debate, asker, 0)).toMatchObject({ counts: [1, 0] });
  const signature = sessions.debates.signature();
  renameSync(records, records + '-backup');
  writeFileSync(records, 'in the way');
  try {
    expect(await sessions.debates.vote(debate, asker, 1)).toEqual({ status: 503, error: 'FRAMES could not save your vote. Try again.' });
    expect(sessions.debates.views()[0]).toMatchObject({ counts: [1, 0], votes: { [asker]: 0 } });
    expect(sessions.debates.signature()).toBe(signature);
  } finally {
    unlinkSync(records);
    renameSync(records + '-backup', records);
  }
  const restarted = new AgentSessions(await ProjectStore.open(folder), connectAgents({}));
  expect(restarted.debates.views()[0]).toMatchObject({ counts: [1, 0], votes: { [asker]: 0 } });
  expect(await restarted.debates.vote(debate, asker, 1)).toMatchObject({ counts: [0, 1] });
});

test('a vote cannot keep the old browser ID while that participant is merging into Host', async () => {
  const voter = 'browser-friend';
  let signalSaving!: () => void, finishAdoption!: () => void;
  const saving = new Promise<void>(resolve => { signalSaving = resolve; });
  const adoption = new Promise<void>(resolve => { finishAdoption = resolve; });
  let hold = false;
  const { store, sessions, say } = await setup({ Codex: player('Codex', [], jokeScript) }, async (file, board) => {
    if (hold && !Object.hasOwn(board.participants, voter)) { signalSaving(); await adoption; }
    await writeAtomic(file, board);
  });
  const debate = await say('@Codex debate joke, the egg or the chicken?');
  await say('I can vote.', voter);
  await sessions.idle();
  hold = true;
  const merged = store.adoptHostBrowser(voter);
  await saving;
  const vote = sessions.debates.vote(debate, voter, 0);
  finishAdoption();
  await merged;
  expect(await vote).toEqual({ status: 403, error: 'Join the board to vote.' });
  expect(sessions.debates.views()[0]).toMatchObject({ counts: [0, 0], votes: {} });
});

test('agents never hand work to each other in a debate, and the limit for everything else stays as it was', () => {
  expect(MAX_AGENT_HOPS).toBe(2);
});

test('a joke debate takes exactly four alternating turns and puts the section, notes, stickers and drawings on the board', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await sessions.idle();
  expect(sessions.debates.views()[0]!.halted).toBeNull();
  expect(seen.map(item => [item.agent, item.turn.turn])).toEqual([['Claude Code', 0], ['Codex', 1], ['Claude Code', 2], ['Codex', 3]]);
  expect(seen.map(item => item.turn.tone)).toEqual([null, 'joke', 'joke', 'joke']);
  const board = store.read();
  const section = board.objects.find(item => item.type === 'section')!;
  expect(section.content.text).toBe('Egg or chicken?');
  const texts = inSection(board).filter(item => item.parent === section.id).map(item => item.content.text);
  expect(texts).toEqual(expect.arrayContaining(['Dinosaurs laid eggs. Case closed.', 'Something that was almost a chicken laid it.', 'Who kept that first egg warm? Exactly.',
    'An egg can’t cross the road.', 'So you admit the parent came first.', 'It can roll. It’s faster.', '🤨', '🥱', '🦖➜🥚➜🐔\nThe family tree', '🐔➜🥚➜🍳\nHow your story ends']));
  expect(board.discussions[0]!.messages.at(-1)!.text).toBe(`Started a debate: [What came first, the egg or the chicken?](frames:${section.id})`);
  const debate = sessions.debates.views().find(item => item.id === ask)!;
  expect(debate.halted).toBeNull();
  expect(debate).toMatchObject({ status: 'voting', tone: 'joke', labels: ['The egg', 'The chicken'], turns: { done: 4, of: 4 } });
  expect(sessions.debates.views()).toHaveLength(1);
});

test('notes land inside the section, never over each other, with text as long as agents write it', async () => {
  const seen: Seen[] = [];
  const long = 'This is a long argument that keeps going so the note has to grow to hold every word of it, and then some more words follow. '.repeat(4);
  const script: Script = (_, d) => done(d.turn === 0
    ? { tone: 'serious', title: 'T', sides: ['March', 'May'], argument: { title: 'A long one', text: long, sources: ['requests'] }, evidence: { kind: 'table', title: 'Rows', source: 'tests', rows: [{ label: 'A very long name of a row that wraps', value: 'Fails' }, { label: 'B', value: 'Passes' }] } }
    : d.turn === 1 ? { argument: { title: 'B', text: long + long, sources: ['tests'] } }
      : d.turn < 4 ? { replies: [{ to: 'p1', text: long }, { to: 'p2', text: 'short' }] }
        : { fair: 'p4', plan: { title: 'If we choose', steps: [long.slice(0, 100), 'two', 'three', 'four'] } });
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, is this a long question?');
  await sessions.idle();
  const board = store.read();
  const section = board.objects.find(item => item.type === 'section')!;
  const inside = inSection(board).filter(item => item.parent === section.id && item.type !== 'sticker');
  expect(inside.length).toBeGreaterThanOrEqual(9);
  for (const a of inside) {
    expect(a.geometry.x).toBeGreaterThanOrEqual(0);
    expect(a.geometry.x + a.geometry.width).toBeLessThanOrEqual(section.geometry.width);
    expect(a.geometry.y + a.geometry.height + FRAME.footer).toBeLessThanOrEqual(section.geometry.height);
    for (const b of inside) if (a !== b) expect(overlaps(a, b), `${a.id} over ${b.id}`).toBe(false);
  }
});

test('a serious debate takes six turns, links only real sources and drops evidence without one', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, seriousScript), Codex: player('Codex', seen, seriousScript) });
  const ask = await say('@Codex debate @Claude Code Should we launch in March or wait until May?');
  await sessions.idle();
  expect(seen.map(item => [item.agent, item.turn.turn])).toEqual([['Codex', 0], ['Claude Code', 1], ['Codex', 2], ['Claude Code', 3], ['Codex', 4], ['Claude Code', 5]]);
  const debate = sessions.debates.views().find(item => item.id === ask)!;
  expect(debate.tone).toBe('serious');
  const byRef = Object.fromEntries(debate.posts.map(post => [post.ref, post]));
  expect(byRef['p1']!.sources).toEqual([{ objectId: 'requests', label: 'Customer requests' }]);
  expect(byRef['p2']!.kind).toBe('evidence');
  const second = debate.posts.find(post => post.text.startsWith('Wait until May'))!;
  expect(second.sources).toEqual([]);
  expect(debate.posts.filter(post => post.kind === 'plan').map(post => post.text.split('\n')[0])).toEqual(['If we choose March', 'If we choose May']);
  expect(debate.posts.filter(post => post.fair !== null)).toHaveLength(2);
  const board = store.read();
  expect(board.objects.filter(item => item.type === 'image')).toHaveLength(1);
  expect(board.objects.filter(item => item.type === 'shape')).toHaveLength(1);
});

test('"for fun" in the question decides the tone before any agent answers', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  await say('@Claude Code debate @Codex Is a hot dog a sandwich, just for fun?');
  await sessions.idle();
  expect(seen[0]!.turn).toMatchObject({ tone: 'joke', asked: 'joke' });
  expect(seen).toHaveLength(4);
});

test('a question that asks for no tone is judged by the first agent, and its judgement sets the number of turns', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, seriousScript), Codex: player('Codex', seen, seriousScript) });
  await say('@Claude Code debate @Codex Should we migrate?');
  await sessions.idle();
  expect(seen[0]!.turn).toMatchObject({ tone: null, asked: null });
  expect(seen).toHaveLength(6);
});

test('ordinary mentions and near misses stay ordinary tasks', async () => {
  const seen: Seen[] = [];
  const ordinary: string[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript, ordinary), Codex: player('Codex', seen, jokeScript, ordinary) });
  await say('@Claude Code what is the difference between @Codex and you?');
  await say('Please @Claude Code debate @Codex tabs or spaces');
  await say('@Claude Code debated @Codex tabs or spaces');
  await sessions.idle();
  expect(seen).toEqual([]);
  expect(ordinary).toEqual(['Claude Code', 'Claude Code', 'Claude Code']);
  expect(store.read().objects.some(item => item.type === 'section')).toBe(false);
});

test('an agent cannot start a debate, only a person', async () => {
  const seen: Seen[] = [];
  const { sessions, id, store } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  const saved = await store.change({ id: 'agent-says', commands: [{ type: 'discuss', discussion: { id: 'agents', objectId: null, message: { id: 'agent-message', text: '@Codex debate @Claude Code tabs or spaces', mentions: [id('Codex'), id('Claude Code')] } } }] }, id('Claude Code'));
  await sessions.dispatchMentions(saved.createdMessages);
  await sessions.idle();
  expect(seen).toEqual([]);
  expect(sessions.debates.views()).toEqual([]);
});

test('a saved request that is dispatched again starts nothing new', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await sessions.idle();
  const message = store.read().discussions[0]!.messages.find(item => item.id === ask)!;
  await sessions.dispatchMentions([{ discussionId: 'thread', message }]);
  await sessions.dispatchMentions([{ discussionId: 'thread', message }]);
  await sessions.idle();
  expect(seen).toHaveLength(4);
  expect(store.read().objects.filter(item => item.type === 'section')).toHaveLength(1);
});

test('one connected agent argues both sides', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({ Codex: player('Codex', seen, jokeScript) });
  await say('@Codex debate What came first, the egg or the chicken?');
  await sessions.idle();
  expect(seen.map(item => item.agent)).toEqual(['Codex', 'Codex', 'Codex', 'Codex']);
  expect(seen[0]!.turn.alone).toBe(true);
  const [first, second] = sessions.debates.views()[0]!.agents;
  expect(first).toBe(second);
  expect(sessions.debates.views()[0]!.status).toBe('voting');
});

test('a turn that fails keeps what was posted, says what happened and lets people vote or stop', async () => {
  const seen: Seen[] = [];
  const broke: Script = (agent, d) => d.turn === 1 ? { status: 'failed', code: 'runtime_error', explanation: 'Codex usage limit reached, resets 2026-12-20T05:00:00.000Z.' } : jokeScript(agent, d);
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, broke), Codex: player('Codex', seen, broke) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await sessions.idle();
  expect(seen).toHaveLength(2);
  const debate = sessions.debates.views().find(item => item.id === ask)!;
  expect(debate.status).toBe('voting');
  expect(debate.halted).toBe('The debate stopped at Codex’s turn 1. Codex usage limit reached, resets 2026-12-20T05:00:00.000Z.');
  expect(inSection(store.read()).map(item => item.content.text)).toContain('Dinosaurs laid eggs. Case closed.');
  const asker = askerOf(store);
  expect(await sessions.debates.vote(ask, asker, 0)).toMatchObject({ votes: { [asker]: 0 } });
  expect(await sessions.debates.end(ask, asker)).toMatchObject({ status: 'closed', result: { winner: 0 } });
});

test('an answer FRAMES cannot read stops the debate in plain words instead of posting junk', async () => {
  const seen: Seen[] = [];
  const rambling: Script = (agent, d) => d.turn === 1 ? { status: 'completed', explanation: 'I think the chicken, honestly.' } : jokeScript(agent, d);
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, rambling), Codex: player('Codex', seen, rambling) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await sessions.idle();
  expect(sessions.debates.views().find(item => item.id === ask)!.halted).toBe('The debate stopped at Codex’s turn 1. Codex did not answer in the form FRAMES needs.');
});

test('only the asker ends the vote or stops the debate, and everyone who joined votes once and may change it', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await say('hi', 'browser-friend');
  await say('hi again', 'browser-other');
  await sessions.idle();
  const debates = sessions.debates;
  const asker = askerOf(store);
  expect(await debates.vote(ask, 'browser-friend', 0)).toMatchObject({ counts: [1, 0] });
  expect(await debates.vote(ask, 'browser-other', 1)).toMatchObject({ counts: [1, 1] });
  expect(await debates.vote(ask, 'browser-friend', 1)).toMatchObject({ counts: [0, 2], votes: { 'browser-friend': 1, 'browser-other': 1 } });
  expect(await debates.vote(ask, 'stranger', 1)).toEqual({ status: 403, error: 'Join the board to vote.' });
  expect(await debates.vote(ask, 'browser-friend', 2)).toEqual({ status: 400, error: 'Choose a side to vote for.' });
  expect(await debates.end(ask, 'browser-friend')).toEqual({ status: 403, error: 'Only the person who asked can end the vote.' });
  expect(await debates.stop(ask, 'browser-other')).toEqual({ status: 403, error: 'Only the person who asked can stop the debate.' });
  expect(debates.views()[0]!.status).toBe('voting');
  expect(await debates.end(ask, asker)).toMatchObject({ status: 'closed', closed: 'ended', result: { winner: 1, counts: [0, 2] } });
  expect(await debates.vote(ask, 'browser-friend', 0)).toEqual({ status: 409, error: 'Voting is not open.' });
  expect(await debates.end(ask, asker)).toEqual({ status: 409, error: 'This debate is over.' });
  // The winner of a joke gets the board's confetti, announced to everyone.
  expect(store.effects.current()).toMatchObject({ kind: 'confetti' });
});

test('a serious winner gets no confetti, and equal votes are a tie', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, seriousScript), Codex: player('Codex', seen, seriousScript) });
  const ask = await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  const asker = askerOf(store);
  await sessions.debates.vote(ask, asker, 0);
  expect(await sessions.debates.end(ask, asker)).toMatchObject({ result: { winner: 0 } });
  expect(store.effects.current()).toBeUndefined();
  const second = await say('@Claude Code debate @Codex seriously, tabs or spaces?');
  await sessions.idle();
  expect(await sessions.debates.end(second, asker)).toMatchObject({ result: { winner: null, counts: [0, 0] } });
});

test('the asker can stop a debate while an agent is working: what the agent made is not posted and no more turns start', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 1) await gate; return jokeScript(agent, d); };
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, slow), Codex: player('Codex', seen, slow) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await expect.poll(() => seen.length).toBe(2);
  const asker = askerOf(store);
  expect(await sessions.debates.stop(ask, 'browser-someone')).toMatchObject({ status: 403 });
  expect(await sessions.debates.stop(ask, asker)).toMatchObject({ status: 'closed', closed: 'stopped' });
  release();
  await sessions.idle();
  expect(seen).toHaveLength(2);
  expect(inSection(store.read()).map(item => item.content.text)).not.toContain('An egg can’t cross the road.');
  expect(sessions.debates.views()[0]).toMatchObject({ status: 'closed', closed: 'stopped', result: null });
});

test('deleting the section while an agent works stops the debate in plain words', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 1) await gate; return jokeScript(agent, d); };
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, slow), Codex: player('Codex', seen, slow) });
  const ask = await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await expect.poll(() => seen.length).toBe(2);
  const everything = store.read().objects.filter(item => item.type === 'section' || item.parent);
  await store.change({ id: 'remove', commands: everything.map(item => ({ type: 'delete' as const, objectId: item.id, expected: item.versions.text, incarnation: item.incarnation })) }, 'browser-asker');
  release();
  await sessions.idle();
  expect(sessions.debates.views().find(item => item.id === ask)!.halted).toBe('The debate stopped at Codex’s turn 1. The section of this debate was removed from the board.');
  expect(seen).toHaveLength(2);
});

test('an object someone moved stays where they put it, and one they deleted is left out', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 2) await gate; return jokeScript(agent, d); };
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, slow), Codex: player('Codex', seen, slow) });
  await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await expect.poll(() => seen.length).toBe(3);
  let board = store.read();
  const moved = board.objects.find(item => item.content.text === 'Dinosaurs laid eggs. Case closed.')!, gone = board.objects.find(item => item.content.text === 'An egg can’t cross the road.')!;
  await store.change({ id: 'move', commands: [
    { type: 'set', objectId: moved.id, field: 'geometry', value: { x: 500, y: 500 }, expected: moved.versions.geometry, incarnation: moved.incarnation },
    { type: 'delete', objectId: gone.id, expected: gone.versions.text, incarnation: gone.incarnation }] }, 'browser-asker');
  release();
  await sessions.idle();
  board = store.read();
  expect(board.objects.find(item => item.id === moved.id)!.geometry).toMatchObject({ x: 500, y: 500 });
  expect(board.objects.some(item => item.id === gone.id)).toBe(false);
  expect(sessions.debates.views()[0]!.status).toBe('voting');
  expect(seen).toHaveLength(4);
});

test('a restart in the middle of a turn ends the debate there, with votes open, and never runs the turn again', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 1) await gate; return jokeScript(agent, d); };
  const first = await setup({ 'Claude Code': player('Claude Code', seen, slow), Codex: player('Codex', seen, slow) });
  const ask = await first.say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await expect.poll(() => seen.length).toBe(2);
  const again: Seen[] = [];
  const restarted = new AgentSessions(await ProjectStore.open(first.folder), connectAgents({ 'Claude Code': player('Claude Code', again, jokeScript), Codex: player('Codex', again, jokeScript) }));
  await restarted.connect();
  await restarted.debates.idle();
  const debate = restarted.debates.views().find(item => item.id === ask)!;
  expect(debate.status).toBe('voting');
  expect(debate.halted).toBe('FRAMES restarted during Codex’s turn 1. What was posted stays.');
  expect(again).toEqual([]);
  release();
  await first.sessions.idle();
  expect(again).toEqual([]);
});

test('a restart after the end keeps the votes and the result and starts no turn', async () => {
  const seen: Seen[] = [];
  const first = await setup({ 'Claude Code': player('Claude Code', seen, jokeScript), Codex: player('Codex', seen, jokeScript) });
  const ask = await first.say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await first.sessions.idle();
  const asker = askerOf(first.store);
  await first.sessions.debates.vote(ask, asker, 1);
  const again: Seen[] = [];
  const restarted = new AgentSessions(await ProjectStore.open(first.folder), connectAgents({ 'Claude Code': player('Claude Code', again, jokeScript), Codex: player('Codex', again, jokeScript) }));
  await restarted.connect();
  await restarted.idle();
  expect(restarted.debates.views().find(item => item.id === ask)).toMatchObject({ status: 'voting', votes: { [asker]: 1 }, counts: [0, 1] });
  await restarted.debates.end(ask, asker);
  const third = new AgentSessions(await ProjectStore.open(first.folder), connectAgents({ 'Claude Code': player('Claude Code', again, jokeScript), Codex: player('Codex', again, jokeScript) }));
  await third.connect();
  await third.idle();
  expect(third.debates.views().find(item => item.id === ask)).toMatchObject({ status: 'closed', result: { winner: 1, counts: [0, 1] } });
  expect(again).toEqual([]);
});

async function completedDebate() {
  const { folder, store, sessions, say } = await setup({ Codex: player('Codex', [], jokeScript) });
  const ask = await say('@Codex debate What came first, the egg or the chicken?', store.ownerId);
  await say('I vote for the second side.', 'browser-friend');
  await say('So do I.', 'browser-other');
  await sessions.idle();
  const beforeLateVoter = store.read();
  const guestCookie = '80dcbdd9-3a94-470a-8a51-30aac47f9372';
  const lateVoter = 'browser-' + createHash('sha256').update(guestCookie).digest('hex');
  await say('So do I.', lateVoter);
  await sessions.debates.vote(ask, store.ownerId, 0);
  await sessions.debates.vote(ask, 'browser-friend', 1);
  await sessions.debates.vote(ask, 'browser-other', 1);
  await sessions.debates.vote(ask, lateVoter, 1);
  await sessions.debates.end(ask, store.ownerId);
  return { folder, store, ask, beforeLateVoter, guestCookie, lateVoter };
}

test('both archive exports carry a debate result and attribute each vote to the same participant on the imported board', async () => {
  const { folder, store, ask, guestCookie, lateVoter } = await completedDebate();
  const source = createBoardServer(store, 'archive-source', folder, undefined, connectAgents({}));
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${(source.address() as AddressInfo).port}/api/export`, { headers: hostHeaders(source) });
    expect(response.status).toBe(200);
    const web = Buffer.from(await response.arrayBuffer());
    const offline = await collect(await exportProject(folder));
    for (const archive of [web, offline]) {
      const target = await project('Imported debate ');
      try {
        await importArchive(archive, target);
        const imported = await ProjectStore.open(target);
        const seen: Seen[] = [];
        const host = createBoardServer(imported, 'archive-target', target, undefined, connectAgents({ Codex: player('Codex', seen, jokeScript) }));
        host.listen(0, '127.0.0.1');
        await once(host, 'listening');
        try {
          await host.agentsConnected();
          await host.idleAgentTasks();
          const answer = await fetch(`http://127.0.0.1:${(host.address() as AddressInfo).port}/api/debates`, {
            headers: { Cookie: `frames_browser=${guestCookie}` },
          });
          expect(answer.status).toBe(200);
          expect(await answer.json()).toMatchObject({ debates: [{
            id: ask, status: 'closed', closed: 'ended', labels: ['The egg', 'The chicken'],
            votes: { [store.ownerId]: 0, 'browser-friend': 1, 'browser-other': 1, [lateVoter]: 1 },
            counts: [1, 3], result: { winner: 1, counts: [1, 3] },
          }] });
          expect(imported.read().participants['browser-friend']).toEqual(store.read().participants['browser-friend']);
          expect(imported.read().participants['browser-other']).toEqual(store.read().participants['browser-other']);
          expect(imported.read().participants[lateVoter]).toEqual(store.read().participants[lateVoter]);
          expect(seen).toEqual([]);
          const files = await entriesOf(archive);
          expect(JSON.parse(files.get('manifest.json')!.toString())).toMatchObject({ version: 3 });
          expect(readFileSync(join(target, '.frames', '.gitignore'), 'utf8').split('\n')).toContain('debates/');
        } finally { host.close(); host.closeAllConnections(); await once(host, 'close'); await imported.idle(); }
      } finally { await cleanup(target); }
    }
  } finally { source.close(); source.closeAllConnections(); await once(source, 'close'); }
});

test('an older archive cannot pick up a debate already left in the destination folder', async () => {
  const { folder } = await completedDebate();
  const archive = await rebuilt(await collect(await exportProject(folder)), files => {
    const manifest = JSON.parse(files.get('manifest.json')!.toString());
    for (const name of manifest.debates as string[]) files.delete(name);
    delete manifest.debates;
    delete manifest.sharedState;
    files.set('manifest.json', Buffer.from(JSON.stringify({ ...manifest, version: 1 })));
  });
  const target = await project('Archive with an existing debate ');
  try {
    cpSync(join(folder, '.frames', 'debates'), join(target, '.frames', 'debates'), { recursive: true });
    await expect(importArchive(archive, target)).rejects.toThrow('This folder already holds debates for this board that are absent from the archive. Import into a new folder. Nothing was imported.');
    expect(readdirSync(join(target, '.frames'))).not.toContain('board.json');
  } finally { await cleanup(target); }
});

test('the host asks for another export if the board snapshot predates a voter joining', async () => {
  const { folder, store, beforeLateVoter } = await completedDebate();
  const host = createBoardServer(store, 'archive-race', folder);
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  const read = vi.spyOn(store, 'read').mockReturnValueOnce(beforeLateVoter);
  try {
    const answer = await fetch(`http://127.0.0.1:${(host.address() as AddressInfo).port}/api/export`, { headers: hostHeaders(host) });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: 'The board changed during export. Export it again to keep the debate votes with their voters.' });
  } finally {
    read.mockRestore();
    host.close(); host.closeAllConnections(); await once(host, 'close');
  }
});

test('a version 1 archive made before votes were included still imports the debate objects', async () => {
  const { store } = await completedDebate();
  const board = store.read();
  const archive = await zipOf([
    ['manifest.json', Buffer.from(JSON.stringify({
      format: 'frames-archive', version: 1, boardId: board.id, title: board.title,
      revision: board.revision, exportedAt: '2026-12-01T00:00:00.000Z',
    }))],
    ['board.json', Buffer.from(serializeBoard(board))],
  ]);
  const target = await project('Legacy debate archive ');
  try {
    await importArchive(archive, target);
    const imported = await ProjectStore.open(target);
    expect(imported.read().objects).toEqual(board.objects);
    expect(new AgentSessions(imported, connectAgents({})).debates.views()).toEqual([]);
  } finally { await cleanup(target); }
});

test('a debate archive refuses missing records, unknown voters, inconsistent results and attempts to restart turns', async () => {
  const { folder, store } = await completedDebate();
  const archive = await collect(await exportProject(folder));
  const name = [...(await entriesOf(archive)).keys()].find(key => /^debates\/[a-f0-9]{32}\.json$/.test(key))!;
  const changed = (fields: object) => rebuilt(archive, files => {
    const record = JSON.parse(files.get(name)!.toString());
    files.set(name, Buffer.from(JSON.stringify({ ...record, ...fields })));
  });
  const target = await project('Invalid debate archive ');
  try {
    await expect(importArchive(await rebuilt(archive, files => { files.delete(name); }), target))
      .rejects.toThrow(`The archive is incomplete: ${name} is missing. Nothing was imported.`);
    for (const fields of [
      { result: { winner: 0, counts: [1, 3] } },
      { status: 'running' },
      { votes: { 'browser-friend': 2 } },
      { votes: { [store.ownerId]: 0, 'browser-friend': 1, 'browser-other': 1, 'unknown-voter': 1 } },
    ]) {
      await expect(importArchive(await changed(fields), target))
        .rejects.toThrow(`The archive's ${name} is not a debate record FRAMES can read for this board. Nothing was imported.`);
    }
    expect(readdirSync(target)).toEqual([]);
  } finally { await cleanup(target); }
});

test('the votes and records of debates stay out of git, and out of another board that finds them in its folder', async () => {
  const first = await setup({ Codex: player('Codex', [], jokeScript) });
  await first.say('@Codex debate What came first, the egg or the chicken?');
  await first.sessions.idle();
  await agentSecret(first.folder);
  expect(readFileSync(join(first.folder, '.frames', '.gitignore'), 'utf8').split('\n')).toContain('debates/');
  const other = await setup({});
  cpSync(join(first.folder, '.frames', 'debates'), join(other.folder, '.frames', 'debates'), { recursive: true });
  expect(new AgentSessions(await ProjectStore.open(first.folder), connectAgents({})).debates.views()).toHaveLength(1);
  expect(new AgentSessions(await ProjectStore.open(other.folder), connectAgents({})).debates.views()).toEqual([]);
});

test('connecting the agents again while a turn runs (saving the agent settings does) leaves the debate running', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 1) await gate; return jokeScript(agent, d); };
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, slow), Codex: player('Codex', seen, slow) });
  await say('@Claude Code debate @Codex What came first, the egg or the chicken?');
  await expect.poll(() => seen.length).toBe(2);
  await sessions.connect();
  expect(sessions.debates.views()[0]).toMatchObject({ status: 'running' });
  release();
  await sessions.idle();
  expect(sessions.debates.views()[0]).toMatchObject({ status: 'voting', halted: null, turns: { done: 4, of: 4 } });
  expect(seen).toHaveLength(4);
});

const rowsOf = (...pairs: [string, string][]) => pairs.map(([label, value]) => ({ label, value }));
const table = (title: string, ...pairs: [string, string][]) => ({ kind: 'table', title, source: 'tests', rows: rowsOf(...pairs) });
/** The first two turns of a serious debate: each side posts an argument and a table. The rest is for the test to script. */
const opening = (d: DebatePayload['debate'], second: unknown = table('What passes today', ['Edit', 'Passes'], ['Share', 'Passes'])) => d.turn === 0
  ? done({ tone: 'serious', title: 'March or May?', sides: ['March', 'May'], argument: { title: 'Launch in March.', text: 'Nine people asked.', sources: ['requests'] }, evidence: table('Test results', ['Sign in', 'Fails'], ['Import', 'Fails'], ['Edit', 'Passes']) })
  : done({ argument: { title: 'Wait until May.', text: 'Two parts fail.', sources: ['tests'] }, ...(second ? { evidence: second } : {}) });
const repliesOf = (views: DebateView[]) => views[0]!.posts.filter(post => post.kind === 'reply');

test('in a serious debate each reply answers a different argument or evidence of the other side, whatever the agent named, so both columns fill', async () => {
  const seen: Seen[] = [];
  // Both agents answer their own posts, and the second one twice the same post.
  const script: Script = (_, d) => d.turn < 2 ? opening(d) : d.turn === 2
    ? done({ replies: [{ to: 'p1', text: 'On the argument.' }, { to: 'p2', text: 'On the evidence.' }] })
    : d.turn === 3 ? done({ replies: [{ to: 'p3', text: 'Back on the argument.' }, { to: 'p3', text: 'Back on the evidence.' }] }) : done({ fair: 'p5', plan: { title: 'If we choose', steps: ['One.'] } });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  const posts = sessions.debates.views()[0]!.posts, byRef = Object.fromEntries(posts.map(post => [post.ref, post]));
  expect(['p1', 'p2', 'p3', 'p4'].map(ref => byRef[ref]!.kind)).toEqual(['argument', 'evidence', 'argument', 'evidence']);
  const replies = posts.filter(post => post.kind === 'reply');
  expect(replies.map(post => [post.text, post.to, post.side, post.column])).toEqual([
    ['On the argument.', 'p3', 0, 1], ['On the evidence.', 'p4', 0, 1],
    ['Back on the argument.', 'p1', 1, 0], ['Back on the evidence.', 'p2', 1, 0],
  ]);
});

test('a reply keeps the post the agent named when it is a different argument or evidence of the other side', async () => {
  const seen: Seen[] = [];
  const script: Script = (_, d) => d.turn < 2 ? opening(d) : d.turn === 2
    ? done({ replies: [{ to: 'p4', text: 'On the table.' }, { to: 'p3', text: 'On the argument.' }] }) : done({ replies: [{ to: 'p1', text: 'On theirs.' }] });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  expect(repliesOf(sessions.debates.views()).slice(0, 2).map(post => [post.text, post.to])).toEqual([['On the table.', 'p4'], ['On the argument.', 'p3']]);
});

test('when the other side posted no evidence, both replies answer its argument', async () => {
  const seen: Seen[] = [];
  const script: Script = (_, d) => d.turn < 2 ? opening(d, null) : done({ replies: [{ to: 'p2', text: 'First point.' }, { to: 'p1', text: 'Second point.' }] });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  const replies = repliesOf(sessions.debates.views());
  expect(replies.slice(0, 2).map(post => [post.text, post.to, post.column])).toEqual([['First point.', 'p3', 1], ['Second point.', 'p3', 1]]);
  expect(replies.slice(2, 4).map(post => post.to)).toEqual(['p2', 'p1']);
});

test('the second side cannot post evidence that shows what is already on the board, and its argument stays', async () => {
  const seen: Seen[] = [];
  const script: Script = (_, d) => d.turn < 2 ? opening(d, table('Which checks fail?', ['sign in', 'fails'], ['Import', 'Fails'], ['Edit', 'Passes'])) : done({ replies: [{ to: 'p1', text: 'A.' }, { to: 'p2', text: 'B.' }] });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  const posts = sessions.debates.views()[0]!.posts;
  expect(posts.filter(post => post.kind === 'evidence').map(post => [post.side, post.text])).toEqual([[0, 'Test results: Sign in Fails, Import Fails, Edit Passes']]);
  expect(posts.filter(post => post.kind === 'argument').map(post => post.side)).toEqual([0, 1]);
});

test('evidence that only shares a row or two with what is on the board is different evidence', async () => {
  const seen: Seen[] = [];
  const script: Script = (_, d) => d.turn < 2 ? opening(d, table('Share and export', ['Edit', 'Passes'], ['Share', 'Passes'], ['Export', 'Passes'])) : done({ replies: [{ to: 'p1', text: 'A.' }] });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  expect(sessions.debates.views()[0]!.posts.filter(post => post.kind === 'evidence').map(post => post.side)).toEqual([0, 1]);
});

const withText = (board: Board, text: string) => board.objects.find(item => item.content.text === text)!;

test('the title of an argument, a plan and a table is a bold text box set flush over its note, plan or table: ordinary objects the board draws in bold', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, seriousScript), Codex: player('Codex', seen, seriousScript) });
  await say('@Codex debate @Claude Code seriously, March or May?');
  await sessions.idle();
  const board = store.read();
  const over = (heading: Board['objects'][number], body: Board['objects'][number]) => {
    expect(heading.type).toBe('text');
    expect(heading.parent).toBe(body.parent);
    expect(heading.style).toMatchObject({ textStyle: 'bold', textAlign: 'left' });
    expect([heading.geometry.x, heading.geometry.width]).toEqual([body.geometry.x, body.geometry.width]);
    expect(heading.geometry.y + heading.geometry.height).toBe(body.geometry.y);
  };
  const march = withText(board, 'Nine people asked for this since October.');
  over(withText(board, 'Launch in March, to a small group.'), march);
  expect(withText(board, 'Launch in March, to a small group.').style.fill).toBe(march.style.fill);
  over(withText(board, 'If we choose March'), withText(board, '1. Fix sign-in by January 30.\n2. Import the data ourselves.'));
  const table = board.objects.find(item => item.type === 'shape')!;
  over(withText(board, 'What passes today'), table);
  expect(table.content.text).toBe('| Sign in | Fails |\n| --- | --- |\n| Edit | Passes |');
  // A chart is a picture that carries its own title.
  expect(board.objects.some(item => item.content.text === 'Requests per month')).toBe(false);
  const debate = sessions.debates.views()[0]!;
  expect(debate.posts.find(post => post.kind === 'argument')!.text).toBe('Launch in March, to a small group.\n\nNine people asked for this since October.');
});

test('replies that do not name two different posts go the way the prompt orders them, so a reply is never put on a post it was not written for', async () => {
  const seen: Seen[] = [];
  const script: Script = (_, d) => d.turn < 2 ? opening(d) : d.turn === 2
    ? done({ replies: [{ to: 'p4', text: 'About the argument.' }, { to: 'p4', text: 'About the evidence.' }] })
    : done({ replies: [{ to: 'p9', text: 'About the argument.' }, { to: 'p2', text: 'About the evidence.' }] });
  const { sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await sessions.idle();
  expect(repliesOf(sessions.debates.views()).slice(0, 4).map(post => [post.text, post.to])).toEqual([
    ['About the argument.', 'p3'], ['About the evidence.', 'p4'], ['About the argument.', 'p1'], ['About the evidence.', 'p2']]);
});

test('a title follows its post when a person moves it and goes with it when they delete it, so later posts never land on a title left behind', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const script: Script = async (agent, d) => { if (d.turn === 2) await gate; return d.turn < 2 ? opening(d) : done({ replies: [{ to: 'p3', text: 'On the argument.' }, { to: 'p4', text: 'On the evidence.' }] }); };
  const { store, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await expect.poll(() => seen.length).toBe(3);
  let board = store.read();
  const moved = withText(board, 'Nine people asked.'), gone = board.objects.find(item => item.type === 'shape' && item.content.text.includes('Share'))!;
  await store.change({ id: 'edit', commands: [
    { type: 'set', objectId: moved.id, field: 'geometry', value: { x: moved.geometry.x + 700, y: moved.geometry.y + 40 }, expected: moved.versions.geometry, incarnation: moved.incarnation },
    { type: 'delete', objectId: gone.id, expected: gone.versions.text, incarnation: gone.incarnation }] }, 'browser-asker');
  release();
  await sessions.idle();
  board = store.read();
  const body = withText(board, 'Nine people asked.'), title = withText(board, 'Launch in March.');
  expect([title.geometry.x, title.geometry.y + title.geometry.height]).toEqual([body.geometry.x, body.geometry.y]);
  expect(board.objects.some(item => item.content.text === 'What passes today')).toBe(false);
  const left = board.objects.filter(item => item.parent === body.parent && item.id !== body.id && item.id !== title.id);
  for (const [index, one] of left.entries()) for (const two of left.slice(index + 1)) {
    const a = one.geometry, b = two.geometry;
    expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, `${one.content.text} overlaps ${two.content.text}`).toBe(false);
  }
});

test('a debate saved before posts carried titles and evidence rows still takes its next turn', async () => {
  const seen: Seen[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const script: Script = async (agent, d) => { if (d.turn === 2) await gate; return opening(d); };
  const { store, folder, sessions, say } = await setup({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) });
  await say('@Claude Code debate @Codex seriously, March or May?');
  await expect.poll(() => seen.length).toBe(3);
  const folderOf = join(folder, '.frames', 'debates');
  const saved = JSON.parse(readFileSync(join(folderOf, readdirSync(folderOf)[0]!), 'utf8')) as Debate;
  const old: Debate = { ...saved, posts: saved.posts.map(({ heading: _heading, shows: _shows, ...post }) => post) };
  const composed = await composeTurn({ board: store.read(), debate: old, turn: { n: 2, side: 0, status: 'running', startedAt: '' }, labels: ['March', 'May'], addAsset: async () => { throw new Error('no chart'); },
    posts: { arguments: [], evidence: [], replies: [{ to: 'p3', text: 'On the argument.' }, { to: 'p4', text: 'On the evidence.' }], stickers: [], drawings: [], fair: [], plans: [] } });
  if (composed.problem) throw new Error('no section');
  expect(composed.debate.posts.filter(post => post.kind === 'reply').map(post => post.to)).toEqual(['p3', 'p4']);
  release();
  await sessions.idle();
});
