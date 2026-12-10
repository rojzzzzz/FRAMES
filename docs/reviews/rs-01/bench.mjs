// RS-01 bench: a fixed set of real mentions, run through the real FRAMES host against a real agent.
// Every exchange is logged by tap.mjs: the agent's own stdin/stdout, and the `frames mcp` traffic the agent drives.
// Usage: node docs/reviews/rs-01/bench.mjs <out folder> [scenario ...]   (env BENCH_EFFORT, BENCH_MODEL, BENCH_FAST=1,
// BENCH_LEAN=1 adds --strict-mcp-config --setting-sources project to every Claude Code run, BENCH_AGENT=codex runs Codex instead
// of Claude Code: BENCH_EFFORT, BENCH_MODEL and BENCH_FAST apply to it too, and the mention says @Codex)
import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises';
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
import { codexAgent } from '../../../dist/server/codex.js';
import { openAgentSettings } from '../../../dist/server/agent-settings.js';

const [outArg, ...only] = process.argv.slice(2);
const out = resolve(outArg);
const tap = fileURLToPath(new URL('./tap.mjs', import.meta.url));
const frames = fileURLToPath(new URL('../../../bin/frames.mjs', import.meta.url));
const claude = join(homedir(), '.local', 'bin', 'claude.exe');
const useCodex = process.env.BENCH_AGENT === 'codex';
const agentKey = useCodex ? 'codex' : 'claude-code';
const codex = process.env.BENCH_CODEX ?? 'codex.exe';
const agentLog = useCodex ? 'codex.jsonl' : 'claude.jsonl';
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
  'S8-conflict': {
    what: 'A person edits the same note while the agent works',
    async seed(store) { await store.change({ id: 'seed', commands: [{ type: 'create', object: note('memo', 'Meeting moved to Thursday at 10. Bring the budget draft and the hiring plan.') }] }); return { origin: 'memo' }; },
    text: '@Claude Code translate this note to Spanish',
    /** As soon as the agent has its prompt (board revision 3), and before it can write, the person rewrites the note. */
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

const jsonLines = async file => existsSync(file) ? (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };

/** What the agent asked of the board and what it got back, from the `frames mcp` logs. */
async function mcpCalls(folder) {
  const calls = [];
  for (const name of (await readdir(folder)).filter(name => name.startsWith('mcp-'))) {
    const lines = await jsonLines(join(folder, name));
    const pending = new Map();
    for (const line of lines) {
      const message = line.dir === 'in' || line.dir === 'out' ? parse(line.data) : undefined;
      if (!message) continue;
      if (line.dir === 'in' && message.method === 'tools/call') pending.set(message.id, { tool: message.params.name, args: message.params.arguments, ms: line.ms });
      if (line.dir === 'out' && pending.has(message.id)) {
        const call = pending.get(message.id); pending.delete(message.id);
        const text = (message.result?.content ?? []).map(part => part.text ?? '').join('');
        calls.push({ ...call, chars: text.length, error: message.result?.isError === true || !!message.error, errorText: message.result?.isError ? text.slice(0, 300) : undefined, took: line.ms - call.ms });
      }
      if (line.dir === 'in' && message.method === 'tools/list') calls.toolsListed = true;
      if (line.dir === 'out' && message.result?.tools) calls.toolDescriptionChars = JSON.stringify(message.result.tools).length;
    }
  }
  return calls;
}

/** The agent's own record of the run: its final JSON result and, from its transcript, every tool it used. */
async function claudeRun(folder) {
  const lines = await jsonLines(join(folder, 'claude.jsonl'));
  const argv = lines.find(line => line.dir === 'argv')?.data ?? [];
  const result = parse(lines.filter(line => line.dir === 'out').map(line => line.data).join('\n'));
  const prompt = lines.filter(line => line.dir === 'in').map(line => line.data).join('\n');
  let transcript = [];
  if (result?.session_id) {
    for (const dir of await readdir(join(homedir(), '.claude', 'projects'))) {
      const file = join(homedir(), '.claude', 'projects', dir, result.session_id + '.jsonl');
      if (existsSync(file)) { transcript = await jsonLines(file); break; }
    }
  }
  const tools = [], errors = [];
  for (const entry of transcript) {
    for (const part of Array.isArray(entry.message?.content) ? entry.message.content : []) {
      if (entry.type === 'assistant' && part.type === 'tool_use') tools.push({ name: part.name, input: JSON.stringify(part.input).slice(0, 160) });
      if (entry.type === 'user' && part.type === 'tool_result' && part.is_error) errors.push(JSON.stringify(part.content).slice(0, 300));
    }
  }
  const effort = transcript.map(entry => entry.effort).find(Boolean);
  return { argv, result, prompt, tools, errors, effort, transcriptEntries: transcript.length };
}

/** Codex's own record of the run, from the App Server notifications the tap logged: settings, tokens, and every item. */
async function codexRun(folder) {
  const lines = await jsonLines(join(folder, 'codex.jsonl'));
  const argv = lines.find(line => line.dir === 'argv')?.data ?? [];
  const messages = lines.filter(line => line.dir === 'out').map(line => parse(line.data)).filter(Boolean);
  const prompt = lines.filter(line => line.dir === 'in').map(line => parse(line.data)).find(m => m?.method === 'turn/start')?.params?.input?.[0]?.text ?? '';
  const started = messages.find(m => m.result?.thread && m.result?.model)?.result ?? {};
  let usage, turn, errors = [];
  const items = [];
  for (const message of messages) {
    if (message.method === 'thread/tokenUsage/updated') usage = message.params.tokenUsage;
    if (message.method === 'turn/completed') turn = message.params.turn;
    if (message.method === 'error') errors.push(JSON.stringify(message.params).slice(0, 300));
    if (message.method === 'item/completed' && message.params.item.type !== 'agentMessage' && message.params.item.type !== 'userMessage' && message.params.item.type !== 'reasoning') items.push(message.params.item);
  }
  const requests = lines.filter(line => line.dir === 'out').map(line => parse(line.data)).filter(m => m?.method && m.id !== undefined).map(m => m.method);
  const describe = item => item.type === 'mcpToolCall' ? `${item.server}.${item.tool}` : item.type === 'commandExecution' ? 'shell' : item.type;
  const detail = item => item.type === 'mcpToolCall' ? JSON.stringify(item.arguments).slice(0, 160) : item.type === 'commandExecution' ? String(item.command).slice(0, 200) : JSON.stringify(item).slice(0, 200);
  return { argv, prompt, started, usage, turn, errors, requests, items: items.map(item => ({ name: describe(item), input: detail(item), status: item.status })), itemTypes: [...new Set(items.map(item => item.type))] };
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
  let mcpRuns = 0;
  // `frames mcp` behind the tap: the agent starts this command, so each start gets its own log.
  const boardTools = { command: process.execPath, args: [tap, join(folder, `mcp-${++mcpRuns}.jsonl`), process.execPath, frames, 'mcp', '--project', store.project] };
  const guides = guideLocations(store.project);
  const adapter = await openAgentSettings(store.project, useCodex ? {
    codex: { product: 'Codex', name: 'Codex', models: () => [], adapter: s => codexAgent(store.project, process.execPath, [tap, join(folder, 'codex.jsonl'), codex], boardTools, s, guides) },
  } : {
    'claude-code': { product: 'Claude Code', name: 'Claude Code', models: () => CLAUDE_MODELS,
      adapter: s => claudeCodeAgent(store.project, process.execPath, [tap, join(folder, 'claude.jsonl'), claude, ...(process.env.BENCH_LEAN ? ['--strict-mcp-config', '--setting-sources', 'project'] : [])], boardTools, s, guides) },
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
    if (scenario.interfere && !interfered && existsSync(join(folder, agentLog)) && (await readFile(join(folder, agentLog), 'utf8')).includes('"dir":"in"')) {
      interfered = true; await scenario.interfere({ url, store });
    }
    progress = await (await fetch(url + `api/agent-task-progress?board=${store.boardId}&` + (origin ? `object=${origin}` : 'scope=board'))).json();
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
  const projectFiles = (await readdir(project)).filter(name => name !== '.frames');
  const calls = await mcpCalls(folder);
  const reads = ['board_info', 'board_outline', 'read_objects', 'search_board', 'read_document', 'search_document', 'read_guide'];
  const common = { scenario: name, what: scenario.what, ok: verdict.ok, detail: verdict.detail, status: progress.map(task => task.status).join(','), ms };
  if (useCodex) {
    const run = await codexRun(folder);
    const total = run.usage?.total ?? {};
    const summary = {
      ...common, turnStatus: run.turn?.status, model: run.started.model, reasoningEffort: run.started.reasoningEffort, serviceTier: run.started.serviceTier, approvalPolicy: run.started.approvalPolicy, sandbox: run.started.sandbox?.type ?? run.started.sandbox,
      tokens: { input: total.inputTokens, cachedInput: total.cachedInputTokens, output: total.outputTokens, reasoning: total.reasoningOutputTokens, total: total.totalTokens },
      promptChars: run.prompt.length, boardCalls: calls.length, boardCallErrors: calls.filter(call => call.error).length, charsRead: calls.filter(call => reads.includes(call.tool)).reduce((sum, call) => sum + call.chars, 0), toolDescriptionChars: calls.toolDescriptionChars,
      sequence: run.items.map(item => item.name), itemTypes: run.itemTypes, itemDetails: run.items, serverRequests: run.requests, errors: run.errors,
      guideOpened: run.items.filter(item => item.name === 'frames.read_guide' || /SKILL\.md|guides/.test(item.input)).map(item => `${item.name} ${item.input}`),
      projectFilesAfter: (await readdir(project)).filter(name => name !== '.frames'), reply: reply.slice(0, 400),
    };
    await writeFile(join(folder, 'summary.json'), JSON.stringify({ ...summary, boardCallLog: calls }, null, 2) + '\n');
    return summary;
  }
  const run = await claudeRun(folder);
  const native = run.tools.filter(tool => !tool.name.startsWith('mcp__frames__') && tool.name !== 'ToolSearch' && tool.name !== 'Skill');
  const summary = {
    scenario: name, what: scenario.what, ok: verdict.ok, detail: verdict.detail, status: progress.map(task => task.status).join(','), ms,
    agentMs: run.result?.duration_ms, turns: run.result?.num_turns, costUsd: run.result?.total_cost_usd,
    model: Object.keys(run.result?.modelUsage ?? {}), effortRecorded: run.effort ?? null, fastMode: run.result && `${run.result.fast_mode_state}${run.result.fast_mode_disabled_reason ? ' (' + run.result.fast_mode_disabled_reason + ')' : ''}`, argvSettings: run.argv.filter((arg, i, all) => ['--model', '--effort', '--settings'].includes(all[i - 1]) || ['--model', '--effort', '--settings'].includes(arg)),
    tokens: run.result?.usage && { input: run.result.usage.input_tokens, cacheRead: run.result.usage.cache_read_input_tokens, cacheWrite: run.result.usage.cache_creation_input_tokens, output: run.result.usage.output_tokens },
    promptChars: run.prompt.length,
    boardCalls: calls.length, boardCallErrors: calls.filter(call => call.error).length, charsRead: calls.filter(call => reads.includes(call.tool)).reduce((sum, call) => sum + call.chars, 0),
    toolDescriptionChars: calls.toolDescriptionChars,
    sequence: run.tools.map(tool => tool.name.replace('mcp__frames__', '')),
    guideOpened: run.tools.filter(tool => tool.name === 'Skill' || tool.name === 'mcp__frames__read_guide').map(tool => tool.input),
    toolSearches: run.tools.filter(tool => tool.name === 'ToolSearch').length,
    nativeTools: native.map(tool => `${tool.name} ${tool.input}`),
    toolErrors: run.errors, permissionDenials: run.result?.permission_denials ?? [], isError: run.result?.is_error,
    projectFilesAfter: projectFiles, reply: reply.slice(0, 400),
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
