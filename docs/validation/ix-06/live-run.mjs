// Live check for IX-06: a real Claude Code hands a picture to a real Codex by mentioning it, the chain runs two agent hops,
// and the third mention is posted with a notice and starts nothing.
// Usage (from the repository root, after `npm run build`): node docs/validation/ix-06/live-run.mjs
// Needs both CLIs signed in and Playwright's Chromium (set PLAYWRIGHT_BROWSERS_PATH if it is not in the default cache).
// Writes live-result.json and both agents' run records next to this file, and screenshots to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { ProjectStore } = await import(pathToFileURL(join(root, 'dist', 'server', 'store.js')).href);
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);

const folder = await mkdtemp(join(tmpdir(), 'frames-ix06-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix06-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': { enabled: true }, codex: { enabled: true } } }));
const store = await ProjectStore.open(folder);
await store.change({ id: 'seed', commands: [{ type: 'create', object: { id: 'brief', type: 'note', content: { text: 'Landing page for a lighthouse tour company: needs one hero picture.' },
  geometry: { x: 100, y: 100, width: 320, height: 160, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } }] });
const host = await launch(folder, { noOpen: true });
// The first two sentences ask for the handoff. The rest steers a real chain so the limit can be seen: Claude Code to Codex (hop 1),
// Codex to Claude Code (hop 2), Claude Code to Codex again (hop 3, which must start nothing).
const request = '@Claude Code I need a hero illustration of a lighthouse at dusk for this brief. You cannot draw it, so hand it to @Codex by mentioning it in your reply. '
  + 'In that mention, ask Codex to illustrate it and, when done, to mention @Claude Code asking for a one-line caption; and tell Claude Code that after writing the caption it should mention @Codex once more asking for a night version.';
const result = { task: 'IX-06', date: new Date().toISOString(), request };
const browser = await chromium.launch();
const progress = async () => (await (await fetch(`${host.url}api/agent-task-progress?board=${store.boardId}&scope=board`)).json());
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(host.url);
  await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Discussion' });
  const field = panel.getByRole('combobox', { name: 'Message' });
  await field.pressSequentially('@Cla');
  await panel.getByRole('option', { name: 'Claude Code' }).click();
  await field.pressSequentially(request.slice('@Claude Code '.length));
  await field.press('Enter');
  // The chain ends when no task has been queued or running for a while.
  let quiet = 0;
  for (const started = Date.now(); Date.now() - started < 25 * 60_000 && quiet < 6;) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const tasks = await progress();
    quiet = tasks.length && tasks.every(task => task.status !== 'active' && task.status !== 'queued') ? quiet + 1 : 0;
    result.tasks = tasks.map(task => ({ agent: task.agentName, status: task.status, ...task.error && { error: task.error } }));
  }
  const notice = panel.getByRole('note');
  result.noticeShown = await notice.first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  result.noticeText = result.noticeShown ? await notice.first().innerText() : undefined;
  await page.screenshot({ path: join(shots, 'live-discussion.png') });
  const board = await (await fetch(`${host.url}api/board`)).json();
  const names = Object.fromEntries(Object.values(board.participants).map(participant => [participant.id, participant.name]));
  const messages = board.discussions.flatMap(discussion => discussion.messages);
  result.messages = messages.map(message => ({ author: names[message.authorId], text: message.text, mentions: message.mentions.map(id => names[id]) }));
  result.pictures = board.objects.filter(object => object.type === 'image').map(object => ({ id: object.id, name: object.name }));
  const answers = messages.filter(message => board.participants[message.authorId]?.kind === 'agent');
  const handedToCodex = answers.some(message => names[message.authorId] === 'Claude Code' && message.mentions.some(id => names[id] === 'Codex'));
  result.passed = handedToCodex && result.pictures.length > 0 && result.tasks?.length === 3 && result.tasks.every(task => task.status === 'completed')
    && result.noticeShown && answers.length === 3 && answers.at(-1)?.mentions.length > 0;
} finally {
  await browser.close();
  await host.stop();
  await cp(join(folder, '.frames', 'runs'), join(here, 'runs'), { recursive: true }).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
await writeFile(join(here, 'live-result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(result.passed ? 0 : 1);
