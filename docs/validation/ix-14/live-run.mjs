// Live check for IX-14: each of the five object actions is started from the mini button with a real agent.
// Usage (from the repository root, after `npm run build`): node docs/validation/ix-14/live-run.mjs
// Needs Claude Code and Codex signed in, and Microsoft Edge (or set BROWSER_CHANNEL). Spends usage: five runs.
// Writes live-result.json and the run records next to this file, and screenshots to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..', '..');
const { ProjectStore } = await import(pathToFileURL(join(root, 'dist', 'server', 'store.js')).href);
const { launch } = await import(pathToFileURL(join(root, 'dist', 'server', 'host.js')).href);

const note = (id, text, x, y) => ({ type: 'create', object: { id, type: 'note', content: { text }, geometry: { x, y, width: 276, height: 170, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } } });
const plan = [
  { id: 'plan', action: 'Shorten', agent: 'Claude Code', text: 'Our team meets every Monday for a whole hour to plan the week, and most people say it could be much shorter, or maybe just every two weeks, because by Wednesday the plan has already changed.', at: [100, 120] },
  { id: 'topic', action: 'Research', agent: 'Codex', text: 'Electric scooter rules in European cities', at: [520, 120] },
  { id: 'screen', action: 'Draw', agent: 'Claude Code', text: 'A login screen: the logo on top, an email field, a password field and a Sign in button below them.', at: [940, 120] },
  { id: 'greet', action: 'Translate', agent: 'Codex', language: 'Spanish', text: 'Good morning, everyone. The report is ready and the meeting moves to Thursday at ten.', at: [100, 520] },
  { id: 'jargon', action: 'Explain', agent: 'Claude Code', text: 'Our sync merges concurrent edits with a CRDT, so nobody needs a lock.', at: [520, 520] },
];
const folder = await mkdtemp(join(tmpdir(), 'frames-ix14-live-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix14-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': { enabled: true }, codex: { enabled: true } } }));
const store = await ProjectStore.open(folder);
await store.change({ id: 'seed', commands: plan.map(p => note(p.id, p.text, ...p.at)) });
const host = await launch(folder, { noOpen: true });
const result = { task: 'IX-14', date: new Date().toISOString(), runs: [] };
// A run is over when its record, written when it ends, shows an outcome.
const records = async () => {
  const names = await readdir(join(folder, '.frames', 'runs')).catch(() => []);
  return Promise.all(names.filter(name => name.endsWith('.json')).sort().map(async name => ({ name, ...JSON.parse(await readFile(join(folder, '.frames', 'runs', name), 'utf8')) })));
};
const readBoard = async () => (await fetch(`${host.url}api/board`)).json();
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(host.url);
  await page.waitForSelector('.react-flow__node');
  await page.waitForTimeout(1500);
  const node = id => page.locator(`.react-flow__node[data-id="${id}"]`);
  for (const step of plan) {
    const before = await readBoard();
    const entry = { action: step.action, agent: step.agent, object: step.id };
    const recordsBefore = (await records()).length;
    await node(step.id).hover({ position: { x: 40, y: 40 } });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, `live-${step.action.toLowerCase()}-1-button.png`) });
    await node(step.id).getByRole('button', { name: 'Ask an agent', exact: true }).click();
    const bar = page.getByRole('dialog');
    await bar.getByRole('button', { name: step.action, exact: true }).click();
    await page.waitForTimeout(500);
    if (step.language) { await bar.getByRole('combobox').selectOption(step.language); await page.waitForTimeout(300); }
    await page.screenshot({ path: join(shots, `live-${step.action.toLowerCase()}-2-agents.png`) });
    await bar.getByRole('button', { name: step.agent, exact: true }).click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(shots, `live-${step.action.toLowerCase()}-3-running.png`) });
    entry.pillWhileRunning = await node(step.id).getByRole('status').first().innerText().catch(() => null);
    for (const started = Date.now(); Date.now() - started < 8 * 60_000;) {
      const finished = (await records()).filter(record => record.outcome);
      if (finished.length > recordsBefore) { const last = finished.at(-1); entry.status = last.outcome.status; entry.usage = last.usage; entry.durationMs = last.durationMs; entry.record = last.name; break; }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    await page.waitForTimeout(1500);
    await node(step.id).hover({ position: { x: 40, y: 40 } }).catch(() => {});
    await page.screenshot({ path: join(shots, `live-${step.action.toLowerCase()}-4-done.png`) });
    const after = await readBoard();
    const messages = after.discussions.flatMap(d => d.messages);
    const asked = messages.filter(m => !before.discussions.flatMap(d => d.messages).some(b => b.id === m.id));
    entry.messages = asked.map(m => ({ author: after.participants[m.authorId]?.name, text: m.text }));
    const origin = after.objects.find(o => o.id === step.id), was = before.objects.find(o => o.id === step.id);
    entry.originalAfter = origin?.content.text;
    entry.changedInPlace = origin?.content.text !== was.content.text;
    const added = after.objects.filter(o => !before.objects.some(b => b.id === o.id));
    entry.added = added.map(o => ({ id: o.id, type: o.type, text: o.content?.text, geometry: o.geometry }));
    entry.addedCoverAnything = added.some(o => after.objects.some(other => other.id !== o.id && !added.some(a => a.id === other.id) && other.type !== 'section' && overlaps(o.geometry, other.geometry)));
    result.runs.push(entry);
  }
  const runs = await readBoard();
  result.requests = runs.discussions.flatMap(d => d.messages).filter(m => m.text.startsWith('@')).length;
  await cp(join(folder, '.frames', 'runs'), join(here, 'runs'), { recursive: true }).catch(() => {});
} finally {
  await browser.close();
  await host.stop();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
await writeFile(join(here, 'live-result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
