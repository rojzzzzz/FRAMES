// RS-01 bench: a fixed set of real mentions, run through the real FRAMES host against a real agent.
// Since AG-31 the host writes one run record per agent task to `.frames/runs`, and this bench reads that record instead of
// wrapping the agent and `frames mcp` in a tap: settings asked and applied, times, tokens, cost, every board tool call,
// native tools, guides, approvals and the agent's own error all come from it. Board calls include scrubbed errorMessage and
// argumentShape (keys, types and lengths, never values). The record is copied next to summary.json as run.json.
// Usage: node docs/reviews/rs-01/bench.mjs <out folder> [scenario ...]   (env BENCH_EFFORT, BENCH_MODEL, BENCH_FAST=1,
// BENCH_RULES=message|system selects where standing mention rules go (default message).
// Claude Code runs with the product's own arguments (since AG-30 that includes --strict-mcp-config --setting-sources project,local),
// BENCH_AGENT=codex runs Codex instead
// of Claude Code: BENCH_EFFORT, BENCH_MODEL and BENCH_FAST apply to it too, and the mention says @Codex)
import { readFile, mkdir, writeFile, readdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { ProjectStore } from '../../../dist/server/store.js';
import { clientDirectory, createBoardServer } from '../../../dist/server/http.js';
import { acquireHostLock } from '../../../dist/server/host-lock.js';
import { agentSecret } from '../../../dist/server/agent-secret.js';
import { guideLocations, installGuides } from '../../../dist/server/guides.js';
import { CLAUDE_MODELS, claudeCodeAgent } from '../../../dist/server/claude-code.js';
import { standingMentionRules } from '../../../dist/server/mention-prompt.js';
import { codexAgent } from '../../../dist/server/codex.js';
import { openAgentSettings } from '../../../dist/server/agent-settings.js';
import { checkDiagram, diagramRequest, existingWork } from './diagram-check.mjs';

const rules = process.env.BENCH_RULES ?? 'message';
if (!['message', 'system'].includes(rules)) throw new Error('BENCH_RULES must be message or system');

const [outArg, ...only] = process.argv.slice(2);
const out = resolve(outArg);
const frames = fileURLToPath(new URL('../../../bin/frames.mjs', import.meta.url));
const claude = join(homedir(), '.local', 'bin', 'claude.exe');
const useCodex = process.env.BENCH_AGENT === 'codex';
const agentKey = useCodex ? 'codex' : 'claude-code';
// Without BENCH_CODEX, FRAMES finds Codex on the PATH as the product does.
const codex = process.env.BENCH_CODEX;
const mention = text => {
  if (!text.includes('@Claude Code')) throw new Error(`Scenario text has no "@Claude Code" to address: ${text}`);
  return text.replace('@Claude Code', mentionName);
};
const mentionName = useCodex ? '@Codex' : '@Claude Code';

const note = (id, text, x = 100, y = 100) => ({ id, type: 'note', content: { text }, geometry: { x, y, width: 240, height: 180, rotation: 0 }, style: { fill: '#f6e8a6', stroke: 'transparent', color: '#26382f' } });
const doc = (id, assetId, x = 400, y = 100) => ({ id, type: 'document', content: { text: '', assetId, images: {} }, geometry: { x, y, width: 640, height: 480, rotation: 0 }, style: { fill: '#ffffff', stroke: 'transparent', color: '#26382f' } });

/** A realistic HTML app of about 270 KB over 4,000 lines (the AN-02 scenario app). */
function largeHtmlApp() {
  const lines = ['<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', '<title>Dashboard</title>', '<style>'];
  lines.push('.logo { height: 40px; }', '.nav { display: flex; gap: 16px; }');
  for (let i = 0; i < 300; i++) lines.push(`.panel-${i} { height: ${40 + (i % 7)}px; padding: ${8 + (i % 5)}px; color: #${(0x223344 + i * 997).toString(16).padStart(6, '0')}; }`);
  lines.push('</style>', '</head>', '<body>', '<header class="top">', '<img class="logo" src="logo.png" alt="Company logo">', '<nav class="nav"><a href="#panel-1">Overview</a></nav>', '</header>', '<main>');
  for (let i = 0; i < 300; i++) {
    lines.push(`<section id="panel-${i}" class="panel panel-${i}">`, `<h2>Panel ${i}</h2>`);
    for (let row = 0; row < 5; row++) lines.push(`<p class="row-${row}">Row ${row} of panel ${i}: quarterly figures, notes and a long sentence that keeps the page heavy enough to matter.</p>`);
    lines.push('</section>');
  }
  lines.push('</main>', '<script>');
  for (let i = 0; i < 500; i++) lines.push(`function handler${i}(event) { return event.target.dataset.panel === 'panel-${i % 300}' ? ${i} : null; }`);
  lines.push('</script>', '</body>', '</html>');
  return lines.join('\n');
}
/** A long Markdown handbook (~150 KB) with one misspelled heading deep inside. */
function handbook() {
  const parts = ['# Team handbook', ''];
  for (let i = 1; i <= 120; i++) {
    parts.push(i === 87 ? `## ${i}. Recieving deliveries` : `## ${i}. Section ${i}`, '');
    for (let p = 0; p < 6; p++) parts.push(`Paragraph ${p} of section ${i}. This handbook explains how the team plans, reviews and ships work, with enough detail to be long.`, '');
  }
  return parts.join('\n');
}
// A 1x1 PNG.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** The fixed scenarios. `seed` builds the board; `check` decides success from the final board and documents. */
const scenarios = {
  'S1-rewrite': {
    what: 'Small edit in place: shorten a note',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('plan', 'The beta test will begin on Friday with a small group of users. The team will review the feedback on Monday before widening access to everyone else on the waiting list.') }] }); return { origin: 'plan' }; },
    text: '@Claude Code shorten this to one sentence',
    async check({ board, before }) {
      const plan = board.objects.find(o => o.id === 'plan');
      return { ok: board.objects.length === 1 && plan.content.text !== before && plan.content.text.length < before.length, detail: plan.content.text };
    },
  },
  'S2-question': {
    what: 'Question only: answer from the board, change nothing',
    async seed(store) {
      await store.change({ id: 'seed', commands: [note('a', 'Launch checklist: copy, pricing page, support macros', 100, 100), note('b', 'Deadline: the launch ships on 14 March', 400, 100), note('c', 'Owner: Priya', 700, 100)].map(object => ({ type: 'create', object })) });
      return { origin: null };
    },
    text: '@Claude Code when does the launch ship, and who owns it?',
    async check({ board, reply, revisionBefore }) {
      return { ok: /14 March|March 14/i.test(reply) && /Priya/.test(reply) && board.objects.every(o => ['a', 'b', 'c'].includes(o.id)) && board.objects.length === 3, detail: reply };
    },
  },
  'S3-large-html': {
    what: 'One-line change in a 270 KB HTML app',
    async seed(store) {
      const asset = await store.addAsset(Buffer.from(largeHtmlApp()), 'text/html', 'app.html');
      await store.change({ id: 'seed', commands: [{ type: 'asset', asset }, { type: 'create', object: doc('app', asset.id) }] });
      return { origin: 'app' };
    },
    text: '@Claude Code leave more space under the logo',
    async check({ documents }) {
      const before = largeHtmlApp(), after = documents.app ?? '';
      const a = before.split('\n'), b = after.split('\n');
      const changed = b.length === a.length ? a.filter((line, i) => line !== b[i]).length : Math.abs(b.length - a.length) + 1;
      return { ok: after !== before && changed <= 3 && /logo/.test(after.split('\n').find((line, i) => line !== a[i]) ?? ''), detail: `${changed} line(s) changed` };
    },
  },
  'S4-large-markdown': {
    what: 'Fix a typo deep in a 150 KB Markdown document',
    async seed(store) {
      const asset = await store.addAsset(Buffer.from(handbook()), 'text/markdown', 'handbook.md');
      await store.change({ id: 'seed', commands: [{ type: 'asset', asset }, { type: 'create', object: doc('handbook', asset.id) }] });
      return { origin: 'handbook' };
    },
    text: '@Claude Code one of the section headings has a spelling mistake. Fix it.',
    async check({ documents }) {
      const after = documents.handbook ?? '';
      return { ok: after === handbook().replace('Recieving', 'Receiving'), detail: after.includes('Receiving deliveries') ? 'fixed' : 'not fixed' };
    },
  },
  'S5-html-app': {
    what: 'Build an interactive HTML app on the board',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('n', 'Ideas for the team page') }] }); return { origin: null }; },
    text: '@Claude Code make a pomodoro timer app on the board: 25 minute work, 5 minute break, start/pause/reset.',
    async check({ board, documents }) {
      const created = board.objects.filter(o => o.id !== 'n' && o.type === 'document');
      const html = created.map(o => documents[o.id] ?? '').find(text => /<script/i.test(text)) ?? '';
      return { ok: /25/.test(html) && /pause/i.test(html) && /reset/i.test(html), detail: `${created.length} document(s), ${html.length} chars of HTML` };
    },
  },
  'S6-image': {
    what: 'Put an existing project image into an HTML page',
    async seed(store) {
      await writeFile(join(store.project, 'hero.png'), png);
      const asset = await store.addAsset(Buffer.from('<!doctype html>\n<html>\n<body>\n<h1>Spring sale</h1>\n<p>Everything 20% off.</p>\n</body>\n</html>\n'), 'text/html', 'sale.html');
      await store.change({ id: 'seed', commands: [{ type: 'asset', asset }, { type: 'create', object: doc('sale', asset.id) }] });
      return { origin: 'sale' };
    },
    text: '@Claude Code add hero.png from the project folder as a hero image at the top of this page',
    async check({ board, documents }) {
      const sale = board.objects.find(o => o.id === 'sale');
      const html = documents.sale ?? '';
      const images = Object.keys(sale?.content?.images ?? {});
      return { ok: images.length > 0 && images.some(name => html.includes(`src="${name}"`)), detail: `images ${JSON.stringify(images)}` };
    },
  },
  'S7-multistep': {
    what: 'Several objects: a diagram plus a summary note',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('steps', 'Signup: 1) enter email 2) confirm email 3) choose plan 4) pay 5) welcome tour') }] }); return { origin: 'steps' }; },
    text: '@Claude Code draw these signup steps as a flowchart diagram next to this note, and add a separate one-line summary note under it.',
    async check({ board }) {
      const added = board.objects.filter(o => o.id !== 'steps');
      const steps = board.objects.find(o => o.id === 'steps');
      return { ok: added.length >= 2 && board.connections && Object.keys(board.connections).length + (Array.isArray(board.connections) ? board.connections.length : 0) >= 1 && steps.content.text.startsWith('Signup:'), detail: `${added.length} new objects: ${[...new Set(added.map(o => o.type))].join(', ')}` };
    },
  },
  'S9-generate-image': {
    what: 'Generate a new hero image and put it in an HTML page (Codex image generation, AG-25)',
    async seed(store) {
      const asset = await store.addAsset(Buffer.from('<!doctype html>\n<html>\n<body>\n<h1>Spring sale</h1>\n<p>Everything 20% off.</p>\n</body>\n</html>\n'), 'text/html', 'sale.html');
      await store.change({ id: 'seed', commands: [{ type: 'asset', asset }, { type: 'create', object: doc('sale', asset.id) }] });
      return { origin: 'sale' };
    },
    text: '@Claude Code add a hero image to this page',
    async check({ board, documents }) {
      const sale = board.objects.find(o => o.id === 'sale');
      const html = documents.sale ?? '';
      const images = Object.keys(sale?.content?.images ?? {});
      return { ok: images.length > 0 && images.some(name => html.includes(`src="${name}"`)), detail: `images ${JSON.stringify(images)}` };
    },
  },
  'S10-diagram': {
    what: 'A flowchart with one decision on a board that already has notes (AN-05)',
    async seed(store) { await store.change({ id: 'seed', commands: existingWork.map(item => ({ type: 'create', object: note(item.id, item.text, item.x, item.y) })) }); return { origin: null }; },
    text: diagramRequest,
    async check({ board }) { return checkDiagram(board); },
  },
  'S8-conflict': {
    what: 'A person edits the same note while the agent works',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('memo', 'Meeting moved to Thursday at 10. Bring the budget draft and the hiring plan.') }] }); return { origin: 'memo' }; },
    text: '@Claude Code translate this note to Spanish',
    /** As soon as the task is active (the agent has its prompt), and before it can write, the person rewrites the note. */
    async interfere({ url, store }) {
      const memo = store.read().objects.find(o => o.id === 'memo');
      await fetch(url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'person-edit', commands: [{ type: 'set', objectId: 'memo', field: 'text', value: 'Meeting moved to Friday at 11. Bring the budget draft.', expected: memo.versions.text, incarnation: memo.incarnation }] }) });
    },
    async check({ board }) {
      const memo = board.objects.find(o => o.id === 'memo');
      const text = memo.content.text;
      return { ok: /viernes/i.test(text) && /11/.test(text), detail: text };
    },
  },
};

/** The one run record the host wrote for this project (one mention, one task). */
async function runRecord(project) {
  const folder = join(project, '.frames', 'runs');
  const files = existsSync(folder) ? (await readdir(folder)).filter(name => name.endsWith('.json')) : [];
  if (files.length !== 1) throw new Error(`Expected one run record in ${folder}, found ${files.length}.`);
  return { file: join(folder, files[0]), record: JSON.parse(await readFile(join(folder, files[0]), 'utf8')) };
}

async function runScenario(name, scenario) {
  const folder = join(out, name);
  const project = join(folder, 'project');
  await mkdir(project, { recursive: true });
  const settings = { version: 1, agents: { [agentKey]: { enabled: true, ...(process.env.BENCH_MODEL ? { model: process.env.BENCH_MODEL } : {}), ...(process.env.BENCH_EFFORT ? { effort: process.env.BENCH_EFFORT } : {}), ...(process.env.BENCH_FAST ? { speed: 'fast' } : {}) } } };
  await mkdir(join(project, '.frames'), { recursive: true });
  await writeFile(join(project, '.frames', 'agents.json'), JSON.stringify(settings));
  await writeFile(join(project, 'AGENTS.md'), 'Project rules for people working in this repository.\n');
  const store = await ProjectStore.open(project);
  const { origin } = await scenario.seed(store);
  await installGuides(store.project);
  const secret = await agentSecret(store.project);
  const owned = await acquireHostLock(store.project);
  // `frames mcp` as the agent starts it, and the agent itself: nothing wraps either.
  const boardTools = { command: process.execPath, args: [frames, 'mcp', '--project', store.project] };
  const guides = guideLocations(store.project);
  const adapter = await openAgentSettings(store.project, useCodex ? {
    codex: { product: 'Codex', name: 'Codex', models: () => [], adapter: s => codexAgent(store.project, codex, [], boardTools, s, guides, rules) },
  } : {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => CLAUDE_MODELS,
      adapter: s => claudeCodeAgent(store.project, claude, [], boardTools, s, guides, undefined, rules) },
  });
  const server = createBoardServer(store, owned.instanceId, clientDirectory, secret, adapter, {});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await server.agentsConnected();
  const url = `http://127.0.0.1:${server.address().port}/`;
  await owned.ready(url);
  const beforeBoard = store.read();
  const agentId = Object.values(beforeBoard.participants).find(p => p.kind === 'agent').id;
  const originText = origin ? beforeBoard.objects.find(o => o.id === origin).content.text : undefined;
  const message = { id: 'ask', text: mention(scenario.text), mentions: [agentId], selection: [] };
  const started = Date.now();
  const posted = await fetch(url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mention', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: origin, message } }] }) });
  if (posted.status !== 200) throw new Error(`${name}: mention not saved (${posted.status}) ${await posted.text()}`);
  let interfered = false, progress = [];
  for (;;) {
    progress = await (await fetch(url + `api/agent-task-progress?board=${store.boardId}&` + (origin ? `object=${origin}` : 'scope=board'))).json();
    // The task has its context and starts the agent: the person edits before the agent can write.
    if (scenario.interfere && !interfered && progress.some(task => task.status === 'active')) { interfered = true; await scenario.interfere({ url, store }); }
    if (progress.length && progress.every(task => task.status !== 'active' && task.status !== 'queued')) break;
    if (Date.now() - started > 11 * 60_000) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  const ms = Date.now() - started;
  const board = store.read();
  const documents = {};
  for (const object of board.objects) if (object.content?.assetId && board.assets[object.content.assetId] && /text|html|markdown/.test(board.assets[object.content.assetId].mediaType)) {
    documents[object.id] = await readFile(store.registeredAsset(object.content.assetId).file, 'utf8');
  }
  const reply = board.discussions[0]?.messages.filter(m => m.authorId === agentId).map(m => m.text).join('\n') ?? '';
  const verdict = await scenario.check({ board, documents, reply, before: originText });
  const closed = once(server, 'close'); server.close(); await store.idle(); server.closeAllConnections(); await closed; await server.idleAgentTasks(); await owned.release();
  const { file, record } = await runRecord(project);
  await copyFile(file, join(folder, 'run.json'));
  const calls = record.boardCalls;
  const reads = ['board_info', 'board_outline', 'read_objects', 'search_board', 'read_document', 'search_document', 'read_guide'];
  const { usage, settings: ran, outcome } = record;
  // The field names of the summaries before AG-31, so table.mjs and the earlier runs stay comparable.
  const summary = {
    scenario: name, what: scenario.what, ok: verdict.ok, detail: verdict.detail, status: progress.map(task => task.status).join(','), ms,
    agentMs: usage.agentDurationMs, turns: usage.turns, costUsd: usage.costUsd, model: [ran.applied.model].filter(Boolean),
    effortRecorded: ran.applied.effort ?? null, fastMode: ran.applied.speed, settingsAsked: ran.asked ?? {}, settingsApplied: ran.applied,
    tokens: { input: usage.inputTokens, cacheRead: usage.cacheReadTokens, cacheWrite: usage.cacheWriteTokens, output: usage.outputTokens, reasoning: usage.reasoningTokens },
    rateLimits: record.rateLimits,
    rulesMode: rules,
    standingRulesChars: standingMentionRules.length,
    userPromptChars: record.request.instructionChars + record.request.contextChars - (rules === 'system' ? standingMentionRules.length : 0),
    promptChars: record.request.instructionChars + record.request.contextChars,
    boardCalls: calls.length, boardCallErrors: calls.filter(call => call.errorCode).length,
    charsRead: calls.filter(call => reads.includes(call.tool)).reduce((sum, call) => sum + call.resultChars, 0),
    sequence: calls.map(call => call.tool), guideOpened: record.guides, toolSearches: record.toolSearches,
    nativeTools: record.nativeTools.map(tool => `${tool.name} ${tool.detail ?? ''}`.trim()),
    toolErrors: calls.filter(call => call.errorCode).map(call => `${call.tool}: ${call.errorCode}`),
    permissionDenials: record.approvals, outcome, times: record.times, durationMs: record.durationMs,
    projectFilesAfter: (await readdir(project)).filter(name => name !== '.frames'), reply: reply.slice(0, 400),
  };
  await writeFile(join(folder, 'summary.json'), JSON.stringify({ ...summary, boardCallLog: calls }, null, 2) + '\n');
  return summary;
}

await mkdir(out, { recursive: true });
const results = [];
for (const [name, scenario] of Object.entries(scenarios)) {
  if (only.length && !only.includes(name)) continue;
  // S9 spends Codex image generation: with no scenario named it runs only for Codex, so a bare Claude run stays the original 8.
  if (!only.length && name === 'S9-generate-image' && !useCodex) continue;
  process.stderr.write(`running ${name}...\n`);
  try { results.push(await runScenario(name, scenario)); }
  catch (error) { results.push({ scenario: name, ok: false, error: String(error?.stack ?? error) }); }
  process.stderr.write(JSON.stringify(results.at(-1)) + '\n');
}
await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n');
process.exit(0);
