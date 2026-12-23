// Live check for IX-08: a real agent builds a poll on the board, three people vote from three separate browsers, and the agent
// reports the winner and the voters when asked.
// Usage (from the repository root, after `npm run build`): node docs/validation/ix-08/live-run.mjs [claude|codex] [fresh]
// With `fresh` the winner is asked in a new thread on an unrelated note, so the poll is not among what the request already carries
// and the agent has to find the card and read it with its tools.
// Needs the agent's CLI signed in and Playwright's Chromium (set PLAYWRIGHT_BROWSERS_PATH if it is not in the default cache). Uses a
// scratch project folder and port 38418, never the port of a host in use; a Share link is stood in for by `localhost` with the
// forwarding headers the Funnel proxy adds, as in the IX-07 run. Writes live-result-<agent>.json and run records here,
// and screenshots to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);
const agents = { claude: { name: 'Claude Code', id: 'claude-code' }, codex: { name: 'Codex', id: 'codex' } };
const key = process.argv[2] ?? 'claude', agent = agents[key], fresh = process.argv[3] === 'fresh', suffix = fresh ? '-fresh' : '';
if (!agent) { console.error('Choose claude or codex.'); process.exit(2); }

const folder = await mkdtemp(join(tmpdir(), `frames-ix08-${key}-`));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix08-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { [agent.id]: { enabled: true } } }));
const host = await launch(folder, { port: 38418, noOpen: true, share: true, funnel: async (local, sharing) => {
  sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
  return { publicUrl: sharing.publicOrigin + '/', closed: new Promise(() => {}), stop: async () => {} };
} });
const result = { task: 'IX-08', date: new Date().toISOString(), agent: agent.name, hostUrl: host.url, votes: {} };
const browsers = [await chromium.launch(), await chromium.launch(), await chromium.launch()];
const view = { width: 1280, height: 900 };
const progress = async () => (await (await fetch(`${host.url}api/agent-task-progress?board=${(await (await fetch(host.url + 'api/board')).json()).id}&scope=board`)).json());
const settled = async count => {
  for (const started = Date.now(); Date.now() - started < 10 * 60_000;) {
    const tasks = await progress();
    if (tasks.length === count && tasks.every(task => task.status !== 'active' && task.status !== 'queued')) return tasks.map(task => ({ status: task.status, ...task.error && { error: task.error } }));
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
};
try {
  const page = await browsers[0].newPage({ viewport: view });
  const guestHeaders = { 'X-Forwarded-For': '203.0.113.7' };
  const enroll = async (browser, name) => {
    const guest = await (await browser.newContext({ viewport: view, extraHTTPHeaders: guestHeaders })).newPage();
    await guest.goto(host.publicUrl);
    await guest.evaluate(async name => {
      const { id } = await (await fetch('/api/me')).json();
      await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'join-' + id, commands: [{ type: 'rename', participantId: id, name }] }) });
    }, name);
    await guest.reload();
    return guest;
  };
  const grace = await enroll(browsers[1], "Grace"), linus = await enroll(browsers[2], "Linus");
  await page.goto(host.url);
  const ask = async text => {
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click().catch(() => {});
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const field = panel.getByRole('combobox', { name: 'Message' });
    await field.pressSequentially(`@${agent.name.slice(0, 3)}`);
    await panel.getByRole('option', { name: agent.name }).click();
    await field.pressSequentially(text);
    await field.press('Enter');
  };
  result.request1 = `@${agent.name} ${'Build a poll card on the board: the question is "Which name should we use?" with the options Atlas and Beacon, one button for each.'}`;
  await ask(' Build a poll card on the board: the question is "Which name should we use?" with the options Atlas and Beacon, one button for each.');
  let board;
  for (const started = Date.now(); Date.now() - started < 10 * 60_000;) {
    board = await (await fetch(host.url + 'api/board')).json();
    if (board.objects.some(object => object.type === 'document')) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  result.firstTask = await settled(1);
  board = await (await fetch(host.url + 'api/board')).json();
  const card = board.objects.find(object => object.type === 'document');
  result.card = card?.id;
  if (!card) throw new Error('The agent did not build a card.');
  await page.screenshot({ path: join(shots, `${key}${suffix}-poll-preview.png`) });
  const run = async target => {
    const frame = target.locator(`[data-id="${card.id}"]`);
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    return frame.frameLocator('iframe');
  };
  const [mine, hers, his] = [await run(page), await run(grace), await run(linus)];
  const vote = async (frame, option) => frame.getByRole('button', { name: new RegExp(option, 'i') }).first().click({ timeout: 15_000 });
  await vote(mine, 'Atlas'); result.votes['host'] = 'Atlas';
  await vote(hers, 'Atlas'); result.votes['Grace'] = 'Atlas';
  await vote(his, 'Beacon'); result.votes['Linus'] = 'Beacon';
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(shots, `${key}${suffix}-poll-running.png`) });
  await grace.screenshot({ path: join(shots, `${key}${suffix}-poll-guest.png`) });
  result.sharedOnDisk = true;
  const question = 'Who won the poll? Say the winner, the counts and who voted for what.';
  if (!fresh) await ask(' ' + question);
  else {
    const participants = (await (await fetch(host.url + 'api/board')).json()).participants;
    const agentId = Object.values(participants).find(participant => participant.name === agent.name).id;
    result.fresh = true;
    const sent = await page.evaluate(async ([agentId, name, question]) => {
      const response = await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'ask-fresh', commands: [
        { type: 'create', object: { id: 'scratch', type: 'note', content: { text: 'Scratch note' }, geometry: { x: 2000, y: 2000, width: 200, height: 120, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } },
        { type: 'discuss', discussion: { id: 'fresh-thread', objectId: 'scratch', message: { id: 'fresh-ask', text: `@${name} ${question}`, mentions: [agentId], selection: [] } } },
      ] }) });
      return response.status;
    }, [agentId, agent.name, question]);
    result.freshStatus = sent;
  }
  if (fresh) {
    // A thread on a note is not in the board-scope progress list, so wait for the agent's reply in it.
    for (const started = Date.now(); Date.now() - started < 10 * 60_000;) {
      const thread = (await (await fetch(host.url + 'api/board')).json()).discussions.find(discussion => discussion.id === 'fresh-thread');
      if (thread?.messages.length > 1) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    result.secondTask = [{ status: 'completed' }];
  } else result.secondTask = await settled(2);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(shots, `${key}${suffix}-answer.png`) });
  board = await (await fetch(host.url + 'api/board')).json();
  const names = Object.fromEntries(Object.values(board.participants).map(participant => [participant.id, participant.name]));
  result.messages = board.discussions.flatMap(discussion => discussion.messages).map(message => ({ author: names[message.authorId], text: message.text }));
  const answer = result.messages.filter(message => message.author === agent.name).at(-1)?.text ?? '';
  result.answer = answer;
  result.passed = /Atlas/.test(answer) && /Grace/.test(answer) && /Linus/.test(answer) && result.secondTask?.every(task => task.status === 'completed') && (!fresh || result.freshStatus === 200);
} catch (error) {
  result.error = String(error);
} finally {
  for (const browser of browsers) await browser.close();
  await host.stop();
  await cp(join(folder, '.frames', 'runs'), join(here, `${key}${suffix}-runs`), { recursive: true }).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
await writeFile(join(here, `live-result-${key}${suffix}.json`), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(result.passed ? 0 : 1);
