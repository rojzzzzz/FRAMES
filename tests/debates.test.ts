import { afterEach, expect, test } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { isDebatePayload, type DebatePayload } from '../src/server/debate-prompt';
import { MAX_AGENT_HOPS } from '../src/domain/agent-mentions';
import { ProjectStore } from '../src/server/store';
import type { Board } from '../src/domain/board';
import { FRAME } from '../src/domain/debate-layout';
import { cleanup, object, project } from './helpers';

type Seen = { agent: string; turn: DebatePayload['debate'] };
type Script = (agent: string, debate: DebatePayload['debate']) => AgentOutcome | Promise<AgentOutcome>;
const done = (value: unknown): AgentOutcome => ({ status: 'completed', explanation: '```json\n' + JSON.stringify(value) + '\n```' });

/** A fake agent that answers debate turns from a script and any other request with one word. */
function player(name: string, seen: Seen[], script: Script, ordinary: string[] = []): AgentAdapter {
  return { async open() { return { async run(payload) {
    if (!isDebatePayload(payload)) { ordinary.push(name); return { status: 'completed', explanation: `${name} answered.` }; }
    seen.push({ agent: name, turn: payload.debate });
    return script(name, payload.debate);
  } }; } };
}
const jokeScript: Script = (_, d) => {
  switch (d.turn) {
    case 0: return done({ tone: 'joke', title: 'Egg or chicken?', sides: ['The egg', 'The chicken'], say: ['Dinosaurs laid eggs. Case closed.', 'Something that was almost a chicken laid it.'] });
    case 1: return done({ say: ['Who kept that first egg warm? Exactly.', 'An egg can’t cross the road.'], reply: { to: 'p2', text: 'So you admit the parent came first.' }, sticker: { on: 'p1', emoji: '🤨' } });
    case 2: return done({ reply: { to: 'p4', text: 'It can roll. It’s faster.' }, sticker: { on: 'p3', emoji: '🥱' }, draw: { emoji: '🦖➜🥚➜🐔', caption: 'The family tree' } });
    default: return done({ draw: { emoji: '🐔➜🥚➜🍳', caption: 'How your story ends' } });
  }
};
const seriousScript: Script = (_, d) => {
  switch (d.turn) {
    case 0: return done({ tone: 'serious', title: 'Launch in March or May?', sides: ['March', 'May'],
      argument: { title: 'Launch in March, to a small group.', text: 'Nine people asked for this since October.', sources: ['requests'] },
      evidence: { kind: 'chart', title: 'Requests per month', source: 'requests', rows: [{ label: 'Oct', value: 1 }, { label: 'Nov', value: 3 }, { label: 'Dec', value: 5 }] } });
    case 1: return done({ argument: { title: 'Wait until May, and launch once.', text: 'Two of five parts still fail.', sources: ['made-up-object'] },
      evidence: { kind: 'table', title: 'What passes today', source: 'tests', rows: [{ label: 'Sign in', value: 'Fails' }, { label: 'Edit', value: 'Passes' }] } });
    case 2: return done({ replies: [{ to: 'p3', text: 'Sign in is one bug with a known cause.' }, { to: 'p4', text: 'Edit already passes.' }] });
    case 3: return done({ replies: [{ to: 'p1', text: 'Three customers use import.' }, { to: 'p2', text: 'Nine requests come from five companies.' }] });
    case 4: return done({ fair: 'p8', plan: { title: 'If we choose March', steps: ['Fix sign-in by January 30.', 'Import the data ourselves.'] } });
    default: return done({ fair: 'p5', plan: { title: 'If we choose May', steps: ['Fix both parts by March 1.'] } });
  }
};

const opened: { folder: string; store: ProjectStore }[] = [];
afterEach(async () => { for (const { folder, store } of opened.splice(0)) { await store.idle(); await cleanup(folder); } });

async function setup(adapters: Record<string, AgentAdapter>) {
  const folder = await project('Debates ');
  const store = await ProjectStore.open(folder);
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
    { type: 'set', objectId: moved.id, field: 'geometry', value: { x: 500, y: 500 }, expected: moved.versions.geometry ?? moved.incarnation, incarnation: moved.incarnation },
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
