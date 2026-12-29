// Runs the real, signed-in agent CLIs through the same adapters and host the product uses.
// Usage: npm run test:live [--visual] [claude] [codex]   (no names: both). Builds first when dist is missing.
// Per agent: a discussion turn and a recall in the next (session resume), then real mentions with the board tools
// (`frames mcp`, guides, settings): Claude answers a question and rewrites a note, Codex answers a question. Then a restart: the host
// stops between two mentions and the agent must still know the first, through the session binding saved in .frames/recovery.
// Every outcome is one stable line: `RESULT <pass|fail|skip> <agent> <scenario> <code>`. A usage limit is `skip limit_reached`,
// not a failure. Exit code 1 when any outcome is `fail`. The log goes to $LIVE_LOG (default .scratch/live/test-live.log)
// and a table to $GITHUB_STEP_SUMMARY when set.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { heartReplyProblem, liveOutcome } from './live-visual.ts';

const rootPath = fileURLToPath(new URL('../', import.meta.url));
if (!existsSync(join(rootPath, 'dist', 'server', 'claude-code.js'))) {
  const build = spawnSync('npm run build', { cwd: rootPath, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
const load = async name => import(pathToFileURL(join(rootPath, 'dist', 'server', name)).href);
const { claudeCodeAgent } = await load('claude-code.js');
const { codexAgent } = await load('codex.js');
const { ProjectStore } = await load('store.js');
const { launch } = await load('host.js');

const logFile = process.env.LIVE_LOG ?? join(rootPath, '.scratch', 'live', 'test-live.log');
mkdirSync(dirname(logFile), { recursive: true });
writeFileSync(logFile, '');
const say = line => { console.log(line); appendFileSync(logFile, line + '\n'); };

const agents = {
  claude: { name: 'Claude Code', settingsId: 'claude-code', create: claudeCodeAgent, limit: ['claude', ['--print', '--output-format', 'json'], 'Reply with only the word pong.'] },
  codex: { name: 'Codex', settingsId: 'codex', create: codexAgent, limit: ['codex', ['exec', '--skip-git-repo-check', '-'], 'Reply with only the word pong.'] },
};
const visual = process.argv.includes('--visual');
const named = process.argv.slice(2).filter(name => name !== '--visual');
const wanted = named.length ? named : Object.keys(agents);
const unknown = wanted.filter(name => !(name in agents));
if (unknown.length) { console.error(`Unknown agent: ${unknown.join(', ')}. Choose claude or codex.`); process.exit(2); }

const note = (id, text, x) => ({ id, type: 'note', content: { text }, geometry: { x, y: 100, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } });
const mentions = {
  heart: {
    async seed(store) {
      // Raster pixels carry the answer; there is no vector source or text metadata to read instead.
      const asset = await store.addAsset(await readFile(new URL('./fixtures/heart.png', import.meta.url)), 'image/png', 'picture.png');
      await store.change({ id: 'seed', commands: [{ type: 'asset', asset }, { type: 'create', object: { id: 'picture', type: 'image', content: { text: 'picture.png', assetId: asset.id }, geometry: { x: 100, y: 200, width: 400, height: 320, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#000000' } } }] });
      return 'picture';
    },
    text: name => `@${name} where is the heart in this picture? Look at the rendered picture with view_object. Answer its center in board coordinates in exactly this form: x=NUMBER, y=NUMBER. Do not change the board.`,
    check({ board, reply, boardCalls }) {
      say(`EVIDENCE heart revision=${board.revision} reply=${JSON.stringify(reply)} expected=heart-center-near-(380,295)`);
      return heartReplyProblem(reply, board.objects.length, boardCalls);
    },
  },
  question: {
    async seed(store) {
      await store.change({ id: 'seed', commands: [note('a', 'Launch checklist: copy, pricing page, support macros', 100), note('b', 'Deadline: the launch ships on 14 March', 400), note('c', 'Owner: Priya', 700)].map(object => ({ type: 'create', object })) });
      return null;
    },
    text: name => `@${name} when does the launch ship, and who owns it?`,
    check: ({ board, reply }) => /14 March|March 14/i.test(reply) && /Priya/.test(reply) && board.objects.length === 3 ? undefined : `unexpected answer: ${reply.slice(0, 200)}`,
  },
  rewrite: {
    original: 'The beta test will begin on Friday with a small group of users. The team will review the feedback on Monday before widening access to everyone else on the waiting list.',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('plan', this.original, 100) }] }); return 'plan'; },
    text: name => `@${name} shorten this to one sentence`,
    check({ board }) {
      const text = board.objects.find(item => item.id === 'plan')?.content.text ?? '';
      return board.objects.length === 1 && text !== this.original && text.length < this.original.length ? undefined : `note not shortened: ${text.slice(0, 200)}`;
    },
  },
};
const plan = { claude: ['question', 'rewrite'], codex: ['question'] };

/** Why a failed agent cannot work, asked of the CLI itself: its usage limit is reached, or not. */
function limitReached(key) {
  const [command, args, input] = agents[key].limit;
  const run = spawnSync(command, args, { input, encoding: 'utf8', shell: process.platform === 'win32', timeout: 120_000, windowsHide: true });
  return /usage limit|hit your limit|limit reached|rate.?limit/i.test(`${run.stdout}\n${run.stderr}`);
}

const context = { requestId: 'live', taskId: 'live', requester: 'host', call: () => { throw new Error('Unexpected board tool call.'); } };
const outcomes = [];
function record(key, scenario, failure) {
  const { name } = agents[key];
  const result = liveOutcome(failure, () => limitReached(key));
  outcomes.push({ agent: name, scenario, ...result });
  say(`RESULT ${result.status} ${key} ${scenario} ${result.code}${result.detail ? ' | ' + result.detail.replace(/\s+/g, ' ').slice(0, 300) : ''}`);
  return result.status === 'pass';
}

async function smoke(key) {
  const folder = await mkdtemp(join(tmpdir(), `frames-live-${key}-`));
  try {
    const session = await agents[key].create(folder).open({ boardId: 'live', agentId: key, name: agents[key].name });
    for (const scenario of ['discussion', 'resume']) {
      const outcome = await session.run({ scenario }, context);
      if (!record(key, scenario, outcome.status === 'completed' ? undefined : { code: outcome.code ?? outcome.status, detail: outcome.explanation })) return;
    }
  } catch (error) { record(key, 'smoke', { code: 'exception', detail: String(error?.message ?? error) }); }
  finally { await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

async function mention(key, scenario) {
  const { name, settingsId } = agents[key];
  const folder = await mkdtemp(join(tmpdir(), `frames-live-${key}-`));
  let host;
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(folder, '.frames'), { recursive: true });
    await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { [settingsId]: { enabled: true } } }));
    const spec = mentions[scenario];
    const store = await ProjectStore.open(folder);
    const origin = await spec.seed(store);
    host = await launch(folder, { noOpen: true });
    const read = async path => (await fetch(host.url + path)).json();
    const before = await read('api/board');
    const agent = Object.values(before.participants).find(item => item.kind === 'agent' && item.name === name);
    if (!agent) return record(key, `mention-${scenario}`, { code: 'agent_missing', detail: `${name} did not join the board` });
    const message = { id: 'ask', text: spec.text(name), mentions: [agent.id], selection: [] };
    const posted = await fetch(host.url + 'api/commands', { method: 'POST', headers: { 'X-Frames-Host': new URLSearchParams(new URL(host.browserUrl).hash.slice(1)).get('host'), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mention', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: origin, message } }] }) });
    if (posted.status !== 200) return record(key, `mention-${scenario}`, { code: 'mention_not_saved', detail: `HTTP ${posted.status}` });
    const started = Date.now();
    let tasks = [];
    while (Date.now() - started < 11 * 60_000) {
      tasks = await read(`api/agent-task-progress?board=${store.boardId}&${origin ? `object=${origin}` : 'scope=board'}`);
      if (tasks.length && tasks.every(task => task.status !== 'active' && task.status !== 'queued')) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const task = tasks[0];
    const board = await read('api/board');
    const reply = board.discussions[0]?.messages.filter(item => item.authorId === agent.id).map(item => item.text).join('\n') ?? '';
    // Draining also waits for run records, so their board-call evidence is complete before judging the answer.
    await host.stop();
    const runs = await readRuns(folder);
    const boardCalls = runs.flatMap(run => run.boardCalls ?? []);
    if (visual) say(`EVIDENCE ${key} board_calls=${JSON.stringify(boardCalls)}`);
    if (!task || task.status !== 'completed') return record(key, `mention-${scenario}`, { code: task?.error?.code ?? 'timeout', detail: task?.error?.message ?? 'The mention did not finish.' });
    const problem = spec.check({ board, reply, boardCalls });
    record(key, `mention-${scenario}`, problem ? { code: 'unexpected_result', detail: problem } : undefined);
  } catch (error) { record(key, `mention-${scenario}`, { code: 'exception', detail: String(error?.message ?? error) }); }
  finally {
    await host?.stop();
    // Keep only sanitized diagnostics, never agent-secret, board contents or assets.
    const destination = join(logFile + '.diagnostics', `${key}-${scenario}`);
    for (const kind of ['logs', 'runs']) await cp(join(folder, '.frames', kind), join(destination, kind), { recursive: true }).catch(() => {});
    say(`DIAGNOSTICS ${key} ${scenario} ${destination}`);
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** The host stops between two mentions: the second host must resume the agent's own session, so the agent still knows the first. */
async function restart(key) {
  const { name, settingsId } = agents[key], scenario = 'restart';
  const folder = await mkdtemp(join(tmpdir(), `frames-live-${key}-`));
  const word = `MARIGOLD${Math.floor(Math.random() * 9000 + 1000)}`;
  let host;
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(folder, '.frames'), { recursive: true });
    await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { [settingsId]: { enabled: true } } }));
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [{ type: 'create', object: note('a', 'Launch checklist', 100) }] });
    const sessions = async () => JSON.parse(await readFile(join(folder, '.frames', 'recovery', 'sessions.json'), 'utf8')).bindings;
    /** Saves a message to the agent and waits for every task of the discussion to end. Returns the agent's newest reply. */
    async function ask(id, text, first) {
      const read = async path => (await fetch(host.url + path)).json();
      const agent = Object.values(await read('api/board').then(board => board.participants)).find(item => item.kind === 'agent' && item.name === name);
      if (!agent) throw new Error(`${name} did not join the board`);
      const message = { id, text, mentions: [agent.id] };
      const command = first ? { type: 'discuss', discussion: { id: 'thread', objectId: 'a', message } } : { type: 'reply', discussionId: 'thread', message };
      const posted = await fetch(host.url + 'api/commands', { method: 'POST', headers: { 'X-Frames-Host': new URLSearchParams(new URL(host.browserUrl).hash.slice(1)).get('host'), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: `save-${id}`, commands: [command] }) });
      if (posted.status !== 200) throw new Error(`The message was not saved: HTTP ${posted.status}`);
      const started = Date.now();
      for (;;) {
        const tasks = await read(`api/agent-task-progress?board=${store.boardId}&object=a`);
        const mine = tasks.find(task => task.requestId === id);
        if (mine && mine.status !== 'active' && mine.status !== 'queued') {
          if (mine.status !== 'completed') throw Object.assign(new Error(mine.error?.message ?? mine.status), { code: mine.error?.code ?? mine.status });
          break;
        }
        if (Date.now() - started > 11 * 60_000) throw Object.assign(new Error('The mention did not finish.'), { code: 'timeout' });
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      const board = await read('api/board');
      return { agent, reply: board.discussions[0].messages.filter(item => item.authorId === agent.id).at(-1)?.text ?? '' };
    }
    host = await launch(folder, { noOpen: true });
    const { agent } = await ask('first', `@${name} Remember the code word ${word}. Reply with only the word ok. Do not change the board.`, true);
    const before = (await sessions())[agent.id]?.id;
    await host.stop();
    host = await launch(folder, { noOpen: true });
    const { reply } = await ask('second', `@${name} What code word did I ask you to remember? Reply with only that word. Do not change the board.`, false);
    const after = (await sessions())[agent.id]?.id;
    say(`EVIDENCE ${key} restart session=${before === undefined ? 'none' : 'saved'} resumed=${before === after} reply=${JSON.stringify(reply)}`);
    const problem = !before ? 'no session binding was saved' : before !== after ? 'a new session replaced the saved one' : !reply.includes(word) ? `the agent did not recall the code word: ${reply.slice(0, 200)}` : undefined;
    record(key, scenario, problem ? { code: 'unexpected_result', detail: problem } : undefined);
  } catch (error) { record(key, scenario, { code: error?.code ?? 'exception', detail: String(error?.message ?? error) }); }
  finally { await host?.stop(); await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); }
}

async function readRuns(folder) {
  const directory = join(folder, '.frames', 'runs');
  const names = await readdir(directory).catch(() => []);
  return Promise.all(names.filter(name => name.endsWith('.json')).map(async name => JSON.parse(await readFile(join(directory, name), 'utf8'))));
}

for (const key of wanted) {
  if (!visual) await smoke(key);
  for (const scenario of visual ? ['heart'] : plan[key]) await mention(key, scenario);
  if (!visual) await restart(key);
}

const failures = outcomes.filter(item => item.status === 'fail').length;
if (process.env.GITHUB_STEP_SUMMARY) {
  const icon = { pass: 'PASS', fail: 'FAIL', skip: 'SKIPPED' };
  const rows = outcomes.map(item => `| ${icon[item.status]} | ${item.agent} | ${item.scenario} | \`${item.code}\` | ${item.detail.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 200)} |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['## Live agents', '', '| Result | Agent | Scenario | Code | Detail |', '| --- | --- | --- | --- | --- |', ...rows, ''].join('\n'));
}
say(`SUMMARY pass=${outcomes.filter(item => item.status === 'pass').length} fail=${failures} skip=${outcomes.filter(item => item.status === 'skip').length}`);
process.exit(failures ? 1 : 0);
