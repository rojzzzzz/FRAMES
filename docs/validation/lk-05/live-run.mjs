// Live check for LK-05: a real Claude Code reads a link card's URL, title and kind from a mention and adds a new link card.
// Usage (from the repository root, after `npm run build`): node docs/validation/lk-05/live-run.mjs
// Needs Claude Code signed in and Playwright's Chromium. The host runs on a free port against a scratch folder, without sharing.
// Writes live-result.json and the run records next to this file, and a screenshot to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { ProjectStore } = await import(pathToFileURL(join(root, 'dist', 'server', 'store.js')).href);
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);

const folder = await mkdtemp(join(tmpdir(), 'frames-lk05-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-lk05-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': { enabled: true } } }));
const store = await ProjectStore.open(folder);
// A made-up document address: nothing is signed into, and no page is fetched by FRAMES or needed by the agent.
const address = 'https://docs.google.com/document/d/lk05-made-up-id/edit';
await store.change({ id: 'seed', commands: [{ type: 'create', object: { id: 'brief', type: 'link',
  content: { text: 'Launch plan', url: address, preview: { status: 'unavailable', site: 'docs.google.com' } },
  geometry: { x: 100, y: 100, width: 240, height: 264, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } }] });
const host = await launch(folder, { noOpen: true, share: false });
const request = '@Claude Code Read this link card. Reply with its address, its title and what kind of page it is. '
  + 'Then add a new link card titled FAQ for the same address with #faq added at the end, to the right of this card.';
const result = { task: 'LK-05', date: new Date().toISOString(), host: host.url, address, request };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(host.url);
  await page.locator('.react-flow__node[data-id="brief"]').click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Discuss', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Discussion' });
  const field = panel.getByRole('combobox', { name: 'Message' });
  await field.pressSequentially('@Cla');
  await panel.getByRole('option', { name: 'Claude Code' }).click();
  await field.pressSequentially(request.slice('@Claude Code '.length));
  await field.press('Enter');
  // The task is over when the agent's answer is on the board.
  const answered = async () => (await (await fetch(`${host.url}api/board`)).json()).discussions.some(discussion => discussion.messages.some(message => message.authorId !== discussion.messages[0].authorId));
  for (const started = Date.now(); Date.now() - started < 5 * 60_000 && !(await answered());) await new Promise(resolve => setTimeout(resolve, 3000));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, 'live-board.png') });
  const board = await (await fetch(`${host.url}api/board`)).json();
  const names = Object.fromEntries(Object.values(board.participants).map(participant => [participant.id, participant.name]));
  result.messages = board.discussions.flatMap(discussion => discussion.messages).map(message => ({ author: names[message.authorId], text: message.text }));
  result.newLinks = board.objects.filter(object => object.type === 'link' && object.id !== 'brief').map(object => ({ id: object.id, content: object.content, createdBy: names[object.provenance.createdBy] }));
  const reply = result.messages.filter(message => message.author === 'Claude Code').map(message => message.text).join('\n');
  result.replyHasAddress = reply.includes(address);
  result.replyHasTitle = reply.includes('Launch plan');
  result.replyHasKind = /google doc/i.test(reply);
  const records = await Promise.all((await readdir(join(folder, '.frames', 'runs'))).map(async name => JSON.parse(await readFile(join(folder, '.frames', 'runs', name), 'utf8'))));
  result.tasks = records.map(record => ({ agent: record.agent, status: record.outcome.status, boardCalls: record.boardCalls.map(call => call.tool) }));
  result.passed = result.tasks.length === 1 && result.tasks[0].status === 'completed' && result.replyHasAddress && result.replyHasKind
    && result.newLinks.length === 1 && result.newLinks[0].content.url === address + '#faq' && result.newLinks[0].content.text === 'FAQ' && result.newLinks[0].content.preview.status === 'unavailable';
} finally {
  await browser.close();
  await host.stop();
  await cp(join(folder, '.frames', 'runs'), join(here, 'runs'), { recursive: true }).catch(() => {});
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
await writeFile(join(here, 'live-result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(result.passed ? 0 : 1);
