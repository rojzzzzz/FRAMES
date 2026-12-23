// Live check for IX-05: a real agent asks a question with a few clear answers, a person answers with one click, and the agent carries on.
// Usage (from the repository root, after `npm run build`): node docs/validation/ix-05/live-run.mjs [claude|codex]
// Needs the agent's CLI signed in and Playwright's Chromium (set PLAYWRIGHT_BROWSERS_PATH if it is not in the default cache).
// Writes live-result.json and the agent's run records next to this file, and screenshots to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { ProjectStore } = await import(pathToFileURL(join(root, 'dist', 'server', 'store.js')).href);
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);
const agents = { claude: { name: 'Claude Code', id: 'claude-code' }, codex: { name: 'Codex', id: 'codex' } };
const key = process.argv[2] ?? 'claude', agent = agents[key];
if (!agent) { console.error('Choose claude or codex.'); process.exit(2); }

const folder = await mkdtemp(join(tmpdir(), `frames-ix05-${key}-`));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix05-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { [agent.id]: { enabled: true } } }));
const store = await ProjectStore.open(folder);
await store.change({ id: 'seed', commands: [{ type: 'create', object: { id: 'hero', type: 'note', content: { text: 'Hero copy: FRAMES is a shared board where people and AI agents work on the same canvas, so ideas turn into finished work without switching tools.' },
  geometry: { x: 100, y: 100, width: 320, height: 220, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } }] });
const host = await launch(folder, { noOpen: true });
const request = `@${agent.name} Make the hero copy better. Check with me which direction I want before you change it.`;
const result = { task: 'IX-05', date: new Date().toISOString(), agent: agent.name, request };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(host.url);
  await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Discussion' });
  const field = panel.getByRole('combobox', { name: 'Message' });
  await field.pressSequentially(`@${agent.name.slice(0, 3)}`);
  await panel.getByRole('option', { name: agent.name }).click();
  await field.pressSequentially(request.slice(agent.name.length + 2));
  await field.press('Enter');
  const group = panel.getByRole('group', { name: 'Quick replies' });
  await group.waitFor({ timeout: 8 * 60_000 }).catch(() => {});
  result.offered = await group.getByRole('button').allTextContents();
  await page.screenshot({ path: join(shots, 'live-before-click.png') });
  if (result.offered.length) {
    result.clicked = result.offered.length > 1 ? result.offered[1] : result.offered[0];
    await group.getByRole('button', { name: result.clicked, exact: true }).click();
    await group.waitFor({ state: 'detached', timeout: 10_000 });
    result.buttonsGoneAfterClick = true;
    // The click is an ordinary mention: wait for the second run to end.
    const progress = async () => (await (await fetch(`${host.url}api/agent-task-progress?board=${store.boardId}&scope=board`)).json());
    for (const started = Date.now(); Date.now() - started < 8 * 60_000;) {
      const tasks = await progress();
      if (tasks.length === 2 && tasks.every(task => task.status !== 'active' && task.status !== 'queued')) { result.tasks = tasks.map(task => ({ status: task.status, ...task.error && { error: task.error } })); break; }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    await page.waitForTimeout(1000);
    await page.screenshot({ path: join(shots, 'live-after-click.png') });
  }
  const board = await (await fetch(`${host.url}api/board`)).json();
  const names = Object.fromEntries(Object.values(board.participants).map(participant => [participant.id, participant.name]));
  result.messages = board.discussions.flatMap(discussion => discussion.messages).map(message => ({ id: message.id, author: names[message.authorId], text: message.text, replyTo: message.replyTo, ...message.suggestions && { suggestions: message.suggestions } }));
  result.heroCopy = board.objects.find(object => object.id === 'hero')?.content.text;
  const answers = result.messages.filter(message => message.author === agent.name);
  result.passed = Boolean(result.offered.length) && result.tasks?.length === 2 && result.tasks.every(task => task.status === 'completed') && answers.length === 2
    && result.messages.some(message => message.text === `${result.clicked} @${agent.name}`) && !answers[1]?.suggestions?.length;
} finally {
  await browser.close();
  await host.stop();
  await cp(join(folder, '.frames', 'runs'), join(here, `${key}-runs`), { recursive: true }).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
await writeFile(join(here, `live-result-${key}.json`), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(result.passed ? 0 : 1);
