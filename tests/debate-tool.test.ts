import { afterEach, expect, test } from 'vitest';
import { AgentSessions, connectAgents, type AgentAdapter, type AgentOutcome } from '../src/server/agent-sessions';
import { AGENT_TOOLS, callAgentTool } from '../src/server/agent';
import { boardActivity } from '../src/server/agent-activity';
import { standingMentionRules } from '../src/server/mention-prompt';
import { isDebatePayload } from '../src/server/debate-prompt';
import { ProjectStore } from '../src/server/store';
import { done, jokeScript, seriousScript, type Script, type Seen } from './debate-fakes';
import { cleanup, project } from './helpers';

const opened: { folder: string; store: ProjectStore }[] = [];
afterEach(async () => { for (const { folder, store } of opened.splice(0)) { await store.idle(); await cleanup(folder); } });

type Reply = { status: number; body: any };
/** What an agent does with an ordinary mention: the tool calls it makes, and the answer it ends with. */
type Call = (tool: string, args: Record<string, unknown>) => Promise<Reply>;
type Mention = (call: Call, taskId: string) => Promise<string>;
const events: string[] = [];

/** A fake agent: it plays debate turns from a script and answers every other request by running `mention`. */
function agent(name: string, seen: Seen[], script: Script, mention: Mention, requesters: (string | undefined)[] = [], inTurn?: (call: Call) => Promise<void>): AgentAdapter {
  return { async open() { return { async run(payload, context) {
    if (isDebatePayload(payload)) {
      events.push(`${name} turn ${payload.debate.turn}`);
      seen.push({ agent: name, turn: payload.debate });
      requesters.push(context.requester);
      await inTurn?.((tool, args) => context.call(tool, args) as Promise<Reply>);
      return script(name, payload.debate);
    }
    const explanation = await mention((tool, args) => context.call(tool, args) as Promise<Reply>, context.taskId);
    events.push(`${name} answered`);
    return { status: 'completed', explanation } satisfies AgentOutcome;
  } }; } };
}

async function setup(adapters: Record<string, AgentAdapter>, hostName?: string) {
  events.length = 0;
  const folder = await project('Debate tool ');
  const store = await ProjectStore.open(folder);
  if (hostName) await store.change({ id: 'rename-host', commands: [{ type: 'rename', participantId: store.ownerId, name: hostName }] });
  opened.push({ folder, store });
  const sessions = new AgentSessions(store, connectAgents(adapters));
  await sessions.connect();
  let count = 0;
  const id = (name: string) => Object.values(store.read().participants).find(actor => actor.name === name)!.id;
  const say = async (text: string, by = 'browser-asker') => {
    const messageId = `message-${++count}`, started = store.read().discussions.some(item => item.id === 'thread');
    const mentions = Object.values(store.read().participants).filter(actor => text.includes('@' + actor.name)).map(actor => actor.id);
    const saved = await store.change({ id: `save-${count}`, commands: [started
      ? { type: 'reply', discussionId: 'thread', message: { id: messageId, text, mentions } }
      : { type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: messageId, text, mentions } } }] }, by);
    await sessions.dispatchMentions(saved.createdMessages);
    return messageId;
  };
  const messages = () => store.read().discussions[0]!.messages;
  return { store, sessions, say, id, messages };
}
const startOf = (args: Record<string, unknown>): Mention => async (call, taskId) => {
  (startOf as unknown as { last: Reply }).last = await call('start_debate', { taskId, ...args });
  return 'Started.';
};
const lastStart = () => (startOf as unknown as { last: Reply }).last;

test('an agent that is asked in ordinary words to debate starts one: the asker is the person, the host runs the turns, and the first turn waits for the agent to finish', async () => {
  const seen: Seen[] = [];
  const { store, sessions, say, messages } = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, startOf({ question: 'What came first, the egg or the chicken?', opponent: 'Codex', tone: 'joke' })),
    Codex: agent('Codex', seen, jokeScript, async () => 'Hello.') });
  const ask = await say('@Claude Code can you and @Codex argue about which came first, the egg or the chicken? Make it quick.');
  await sessions.idle();
  expect(lastStart()).toMatchObject({ status: 200, body: { started: true, debate: { id: ask, agents: ['Claude Code', 'Codex'], tone: 'joke' } } });
  expect(seen.map(item => [item.agent, item.turn.turn])).toEqual([['Claude Code', 0], ['Codex', 1], ['Claude Code', 2], ['Codex', 3]]);
  expect(seen[0]!.turn).toMatchObject({ tone: 'joke', asked: 'joke' });
  expect(events[0]).toBe('Claude Code answered');
  expect(events[1]).toBe('Claude Code turn 0');
  const debate = sessions.debates.views().find(item => item.id === ask)!;
  expect(debate).toMatchObject({ askerId: 'browser-asker', status: 'voting', tone: 'joke', turns: { done: 4, of: 4 } });
  expect(store.read().objects.filter(item => item.type === 'section')).toHaveLength(1);
  const texts = messages().map(message => message.text);
  expect(texts.filter(text => text.startsWith('Started a debate: '))).toHaveLength(1);
  expect(texts).toContain('Started.');
});

test('start_debate accepts an opponent under the name other agents are told to mention', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({
    Claude: agent('Claude', seen, jokeScript, startOf({ question: 'Tabs or spaces?', opponent: '@Chatgpt (agent)', tone: 'joke' })),
    Chatgpt: agent('Chatgpt', seen, jokeScript, async () => 'Hello.'),
  }, 'Chatgpt');
  const ask = await say('@Claude can you debate tabs or spaces?');
  await sessions.idle();
  expect(lastStart()).toMatchObject({ status: 200, body: { started: true, debate: { id: ask, agents: ['Claude', 'Chatgpt (agent)'], tone: 'joke' } } });
  expect(seen.map(item => item.turn.agent)).toEqual(['Claude', 'Chatgpt (agent)', 'Claude', 'Chatgpt (agent)']);
});

test('with one other agent connected the opponent can be left out, and with one agent connected it argues both sides', async () => {
  const seen: Seen[] = [];
  const two = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, startOf({ question: 'Tabs or spaces?', tone: 'joke' })),
    Codex: agent('Codex', seen, jokeScript, async () => 'Hi.'),
  });
  await two.say('@Claude Code debate tabs or spaces with the other agent');
  await two.sessions.idle();
  expect(lastStart().body.debate.agents).toEqual(['Claude Code', 'Codex']);
  const alone = await setup({ Codex: agent('Codex', seen, jokeScript, startOf({ question: 'Tabs or spaces?', tone: 'joke' })) });
  await alone.say('@Codex argue both sides of tabs or spaces');
  await alone.sessions.idle();
  expect(lastStart().body.debate.agents).toEqual(['Codex', 'Codex']);
  expect(alone.sessions.debates.views()[0]!.status).toBe('voting');
});

test('with several other agents connected the opponent must be named, and an opponent who is not an agent is refused, naming who is', async () => {
  const seen: Seen[] = [];
  const answers: Reply[] = [];
  const ask = (args: Record<string, unknown>): Mention => async (call, taskId) => { answers.push(await call('start_debate', { taskId, question: 'Tabs or spaces?', ...args })); return 'Done.'; };
  const { sessions, say } = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, ask({})), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.'), Gemini: agent('Gemini', seen, jokeScript, async () => 'Hi.') });
  await say('@Claude Code debate tabs or spaces with somebody');
  await sessions.idle();
  expect(answers[0]).toMatchObject({ status: 400, body: { error: {
    code: 'invalid_arguments', message: 'arguments/opponent: Name the opponent: Codex or Gemini.', details: { path: 'arguments/opponent' },
  } } });
  expect(sessions.debates.views()).toEqual([]);
});

test('the tone the person asked for is passed on, and a serious debate takes six turns', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({
    'Claude Code': agent('Claude Code', seen, seriousScript, startOf({ question: 'Should we launch in March or May?', opponent: 'Codex', tone: 'serious' })),
    Codex: agent('Codex', seen, seriousScript, async () => 'Hi.'),
  });
  await say('@Claude Code and @Codex, debate whether we launch in March or May, and keep it serious.');
  await sessions.idle();
  expect(seen[0]!.turn).toMatchObject({ tone: 'serious', asked: 'serious' });
  expect(seen).toHaveLength(6);
});

test('without a tone the agents judge the question as they do for the typed form', async () => {
  const seen: Seen[] = [];
  const { sessions, say } = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, startOf({ question: 'What came first, the egg or the chicken?', opponent: 'Codex' })),
    Codex: agent('Codex', seen, jokeScript, async () => 'Hi.'),
  });
  await say('@Claude Code and @Codex, debate the egg and the chicken');
  await sessions.idle();
  expect(seen[0]!.turn).toMatchObject({ tone: null, asked: null });
});

test('one message starts one debate: a second call, from the same agent or another, gets the first back and starts nothing', async () => {
  const seen: Seen[] = [];
  const replies: Reply[] = [];
  const twice: Mention = async (call, taskId) => {
    replies.push(await call('start_debate', { taskId, question: 'Tabs or spaces?', opponent: 'Codex', tone: 'joke' }));
    replies.push(await call('start_debate', { taskId, question: 'Something else entirely', opponent: 'Codex', tone: 'serious' }));
    return 'Started.';
  };
  const { sessions, say, store, id } = await setup({ 'Claude Code': agent('Claude Code', seen, jokeScript, twice), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.') });
  const ask = await say('@Claude Code debate tabs or spaces with @Codex, for fun');
  await sessions.idle();
  expect(replies.map(reply => [reply.status, reply.body.started, reply.body.debate.id])).toEqual([[200, true, ask], [200, false, ask]]);
  expect(replies[1]!.body.debate).toMatchObject({ tone: 'joke' });
  expect(seen).toHaveLength(4);
  // Another agent asked for the same message gets the same debate, even after the host restarts.
  const restarted = new AgentSessions(store, connectAgents({ 'Claude Code': agent('Claude Code', seen, jokeScript, twice), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.') }));
  const message = store.read().discussions[0]!.messages.find(item => item.id === ask)!;
  const again = await restarted.debates.startFor(store.read(), { discussionId: 'thread', message, agent: 'Codex', question: 'Other', tone: 'serious' });
  expect(again).toMatchObject({ started: false, debate: { id: ask, agents: [id('Claude Code'), id('Codex')] } });
  expect(restarted.debates.views()).toHaveLength(1);
});

test('a request that came from another agent, an unknown task, a finished task and a call outside a run are refused in plain words', async () => {
  const seen: Seen[] = [];
  const replies: Reply[] = [];
  const handOff: Mention = async () => 'Over to you, @Codex: please debate tabs or spaces with @Claude Code.';
  const tryTool = (extra: Record<string, unknown>): Mention => async (call, taskId) => {
    replies.push(await call('start_debate', { question: 'Tabs or spaces?', tone: 'joke', ...(extra['taskId'] === undefined ? { taskId } : extra) }));
    return 'Ok.';
  };
  const { sessions, say, id } = await setup({ 'Claude Code': agent('Claude Code', seen, jokeScript, handOff), Codex: agent('Codex', seen, jokeScript, tryTool({})) });
  await say('@Claude Code please pass this to Codex');
  await sessions.idle();
  expect(replies[0]).toMatchObject({ status: 403, body: { error: { code: 'debate_refused', message: 'Start a debate only for a person’s message, not for one from another agent.' } } });
  const refusal = 'Start a debate only while answering a person’s message. Send that message’s taskId.';
  const stranger = await sessions.call('Claude Code', { requestId: 'r1', tool: 'start_debate', arguments: { taskId: 'nothing', question: 'Tabs or spaces?' } });
  const outside = await sessions.call('Claude Code', { requestId: 'r2', tool: 'start_debate', arguments: { question: 'Tabs or spaces?' } });
  expect([stranger, outside].map(reply => [reply.status, (reply.body as Reply['body']).error])).toEqual([[403, { code: 'debate_refused', message: refusal }], [403, { code: 'debate_refused', message: refusal }]]);
  const finished = await sessions.call('Claude Code', { requestId: 'r3', tool: 'start_debate', arguments: { taskId: 'message-1', question: 'Tabs or spaces?' } });
  expect(finished.status).toBe(403);
  expect(id('Codex')).toBeTruthy();
  expect(sessions.debates.views()).toEqual([]);
  expect(seen).toEqual([]);
});

test('an agent cannot start a debate from inside a debate turn', async () => {
  const seen: Seen[] = [];
  const inside: Reply[] = [];
  const turn = async (call: Call) => { inside.push(await call('start_debate', { question: 'Another one', opponent: 'Claude Code' })); };
  const asked = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, startOf({ question: 'Tabs or spaces?', opponent: 'Codex', tone: 'joke' })),
    Codex: agent('Codex', seen, jokeScript, async () => 'Hi.', [], turn) });
  await asked.say('@Claude Code debate tabs or spaces with @Codex');
  await asked.sessions.idle();
  expect(inside.map(reply => [reply.status, reply.body.error?.code, reply.body.error?.message])).toEqual([
    [403, 'debate_refused', 'An agent cannot start a debate from inside a debate turn.'], [403, 'debate_refused', 'An agent cannot start a debate from inside a debate turn.']]);
  expect(asked.sessions.debates.views()).toHaveLength(1);
  expect(asked.store.read().objects.filter(item => item.type === 'section')).toHaveLength(1);
});

test('a guest who asks is the asker: only they end the vote, and their turns run as a guest’s', async () => {
  const seen: Seen[] = [];
  const requesters: (string | undefined)[] = [];
  const { sessions, say } = await setup({
    'Claude Code': agent('Claude Code', seen, jokeScript, startOf({ question: 'Tabs or spaces?', opponent: 'Codex', tone: 'joke' }), requesters), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.', requesters) });
  await say('hello', 'browser-guest');
  const ask = await say('@Claude Code debate tabs or spaces with @Codex', 'browser-guest');
  await sessions.idle();
  expect(sessions.debates.views().find(item => item.id === ask)).toMatchObject({ askerId: 'browser-guest', status: 'voting' });
  expect(await sessions.debates.end(ask, 'browser-host')).toMatchObject({ status: 403 });
  expect(await sessions.debates.end(ask, 'browser-guest')).toMatchObject({ status: 'closed', closed: 'ended' });
  expect(new Set(requesters)).toEqual(new Set(['guest']));
});

test('the arguments are checked: a question with words in it is required and the tone is joke or serious', async () => {
  const { store } = await setup({ Codex: agent('Codex', [], jokeScript, async () => 'Hi.') });
  const call = (args: unknown) => callAgentTool(store, 'Codex', { requestId: 'x', tool: 'start_debate', arguments: args }, undefined, () => ({ refused: { status: 403, code: 'debate_refused', message: 'no' } }));
  expect((await call({ taskId: 'a' })).body).toMatchObject({ error: { code: 'invalid_arguments', details: { path: 'arguments/question' } } });
  expect((await call({ taskId: 'a', question: '?!' })).body).toMatchObject({ error: { code: 'invalid_arguments', details: { path: 'arguments/question' } } });
  expect((await call({ taskId: 'a', question: 'Tabs or spaces?', tone: 'angry' })).body).toMatchObject({ error: { code: 'invalid_arguments', details: { path: 'arguments/tone' } } });
  expect((await call({ taskId: 'a', question: 'x'.repeat(301) })).body).toMatchObject({ error: { code: 'too_large' } });
});

test('the tool is listed with the others and tells an agent to use it instead of arguing in the chat, and what is not a request', () => {
  const tool = AGENT_TOOLS.find(item => item.name === 'start_debate')!;
  expect(tool.description).toBe('Start a debate with another agent that FRAMES runs, with a vote. Call this when someone asks you to debate or argue a question with another agent; never argue it in the chat. Mentioning a debate is not a request. Send the message’s taskId and the question; name the opponent when several agents are connected; send tone only if the person said joke or serious. Then end with at most one short line.');
  expect(tool.inputSchema).toMatchObject({ required: ['question'], properties: { question: { maxLength: 300 }, opponent: {}, taskId: {}, tone: { enum: ['joke', 'serious'] } } });
});

test('every mention is told in a few words to call the tool for a request to debate, and that only a request counts', () => {
  expect(standingMentionRules).toContain('To debate or argue a question with another agent, call start_debate; never argue it in the chat. Only a request counts, not a mention of a debate.');
});

test('the activity of the tool is shown as starting a debate', async () => {
  const { store } = await setup({ Codex: agent('Codex', [], jokeScript, async () => 'Hi.') });
  expect(boardActivity(store.read(), { tool: 'start_debate', arguments: {} })).toBe('Starting a debate…');
});

test('the opponent is matched by name whatever its case or an @, and is refused when it is not another connected agent', async () => {
  const seen: Seen[] = [];
  const answers: Reply[] = [];
  const asks = ['@codex', ' CODEX ', 'Gemini', 'Claude Code'];
  let next = 0;
  const ask: Mention = async (call, taskId) => {
    answers.push(await call('start_debate', { taskId, question: `Tabs or spaces ${next}?`, tone: 'joke', opponent: asks[next]! }));
    next++;
    return 'Done.';
  };
  const { sessions, say } = await setup({ 'Claude Code': agent('Claude Code', seen, jokeScript, ask), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.') });
  for (const text of ['@Claude Code debate one', '@Claude Code debate two', '@Claude Code debate three', '@Claude Code debate four']) { await say(text); await sessions.idle(); }
  expect(answers.map(reply => [reply.status, reply.body.debate?.agents ?? reply.body.error.message])).toEqual([
    [200, ['Claude Code', 'Codex']], [200, ['Claude Code', 'Codex']],
    [400, 'arguments/opponent: No connected agent is named Gemini. Name the opponent: Codex.'],
    [400, 'arguments/opponent: Name another agent as the opponent: Codex.']]);
});

test('an agent cannot use the task of another agent’s run, and the question is kept on one line', async () => {
  const seen: Seen[] = [];
  const taken: Reply[] = [];
  let sessions!: AgentSessions;
  const steal: Mention = async (call, taskId) => {
    taken.push(await sessions.call('Codex', { requestId: 'steal', taskId, tool: 'start_debate', arguments: { question: 'Stolen?' } }) as Reply);
    return (await call('start_debate', { question: 'Line one\n\n# Heading [x](frames:abc)\n  and more?', tone: 'joke' })).status === 200 ? 'Started.' : 'Failed.';
  };
  const world = await setup({ 'Claude Code': agent('Claude Code', seen, jokeScript, steal), Codex: agent('Codex', seen, jokeScript, async () => 'Hi.') });
  sessions = world.sessions;
  const ask = await world.say('@Claude Code debate this with Codex');
  await sessions.idle();
  expect(taken[0]).toMatchObject({ status: 403, body: { error: { code: 'debate_refused' } } });
  expect(sessions.debates.views().find(item => item.id === ask)!.question).toBe('Line one # Heading [x](frames:abc) and more?');
  expect(sessions.debates.views()).toHaveLength(1);
});
