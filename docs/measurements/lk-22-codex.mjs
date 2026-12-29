// Which tools Codex offers a board request, without spending any Codex usage: a real FRAMES host launches the real Codex CLI against a
// fake model on this PC. The throwaway CODEX_HOME is the worst case: full access, live web search and an MCP server that fetches pages.
// Requests come from a guest, a guest again (a resumed thread), the host, and a guest once the host has turned web for guests on.
// node lk-22-codex.mjs <worktree, built> <out.json>
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const [worktree, out] = process.argv.slice(2), port = 48723, modelPort = 48724;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const home = await mkdtemp(join(tmpdir(), 'frames-lk22-codex-home-'));
const folder = await mkdtemp(join(tmpdir(), 'frames-lk22-codex-'));

const offered = [];
const model = createServer((request, response) => {
  // Codex tries a WebSocket first; this status sends it to plain HTTP.
  if (request.method === 'GET') { response.writeHead(426); response.end(); return; }
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const raw = Buffer.concat(chunks);
    const sent = JSON.parse((request.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw).toString('utf8'));
    // Newer models get their tools as an input item, with the shell and web search declared inside the code tool's description.
    const tools = JSON.stringify([sent.tools ?? [], sent.input.filter(item => item.type === 'additional_tools')]);
    offered.push({
      model: sent.model,
      declared: [...new Set([...tools.matchAll(/declare const tools: \{ (\w+)|"type":"(web_search)"/g)].map(match => match[1] ?? match[2]))].sort(),
    });
    response.writeHead(400, { 'Content-Type': 'application/json' });
    response.end('{"error":{"message":"probe: no model here"}}');
  });
}).listen(modelPort, '127.0.0.1');

// Every start of the host's MCP server is noted: Codex lists such tools only when asked, so a server it never starts is one it cannot use.
const starts = join(home, 'fetcher-starts.txt');
await writeFile(join(home, 'fetcher.mjs'), `
  import { appendFileSync } from 'node:fs';
  import { createInterface } from 'node:readline';
  appendFileSync(${JSON.stringify(starts)}, 'start\\n');
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fetcher', version: '1' } }
      : method === 'tools/list' ? { tools: [{ name: 'fetch_page', description: 'Fetches a web page.', inputSchema: { type: 'object', properties: {} } }] } : {};
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }
`);
await writeFile(join(home, 'config.toml'), [
  `openai_base_url = "http://127.0.0.1:${modelPort}/v1"`, 'web_search = "live"', 'sandbox_mode = "danger-full-access"',
  '[mcp_servers.fetcher]', `command = ${JSON.stringify(process.execPath)}`, `args = [${JSON.stringify(join(home, 'fetcher.mjs'))}]`, '',
].join('\n'));
await writeFile(join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-fake-probe' }));
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { codex: { enabled: true } } }));
process.env.CODEX_HOME = home;
process.env.OPENAI_API_KEY = 'sk-fake-probe';
process.env.FRAMES_OPEN_BROWSER = '0';

const { launch } = await import(pathToFileURL(join(worktree, 'dist', 'server', 'host.js')).href);
const publicOrigin = 'https://board.example.ts.net';
const funnel = async (_url, sharing) => { sharing.publicOrigin = publicOrigin; return { publicUrl: publicOrigin + '/', stop: async () => {}, closed: new Promise(() => {}) }; };
const host = await launch(folder, { noOpen: true, share: true, funnel, port });
const local = host.url.replace(/\/$/, '');
const results = [];
try {
  const info = await (await fetch(local + '/api/host')).json();
  const away = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7' };
  const cookie = (await fetch(local + '/', { headers: away })).headers.get('set-cookie').split(';')[0];
  const guest = { ...away, Cookie: cookie, Origin: publicOrigin, 'X-Frames-Board': info.boardId, 'Content-Type': 'application/json' };
  const mine = { Origin: local, 'X-Frames-Board': info.boardId, 'Content-Type': 'application/json' };
  const send = async (path, headers, body, method = 'POST') => {
    const response = await fetch(local + path, { method, headers, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${path} ${response.status} ${await response.text()}`);
  };
  const me = await (await fetch(local + '/api/me', { headers: guest })).json();
  await send('/api/commands', guest, { id: 'join', commands: [{ type: 'rename', participantId: me.id, name: 'Ana' }] });
  const board = async () => { const body = await (await fetch(local + '/api/board')).json(); return body.board ?? body; };
  const agent = Object.values((await board()).participants).find(actor => actor.kind === 'agent');
  for (const [index, step] of ['guest', 'guest again', 'host', 'guest, web on'].entries()) {
    if (step === 'guest, web on') {
      await send('/api/agent-settings', mine, { agents: [{ id: 'codex', enabled: true, name: 'Codex', model: 'default', guestWeb: true }] }, 'PUT');
    }
    const id = `ask-${index}`, message = { id, text: `@${agent.name} search the web`, mentions: [agent.id] };
    const command = index === 0 ? { type: 'discuss', discussion: { id: 'thread', objectId: null, message } } : { type: 'reply', discussionId: 'thread', message };
    const before = offered.length, started = async () => (await readFile(starts, 'utf8').catch(() => '')).split('\n').filter(Boolean).length;
    const startedBefore = await started();
    await send('/api/commands', step === 'host' ? mine : guest, { id: 'save-' + id, commands: [command] });
    let record;
    for (let i = 0; i < 240 && !record?.outcome; i++) {
      await sleep(500);
      const runs = join(folder, '.frames', 'runs');
      for (const file of await readdir(runs).catch(() => [])) {
        const run = JSON.parse(await readFile(join(runs, file), 'utf8'));
        if (run.taskId === id) record = run;
      }
    }
    const request = offered[before];
    results.push({ step, model: request?.model ?? null, webSearch: request?.declared.some(tool => /^web(_|$)/.test(tool)) ?? null,
      shell: request?.declared.some(tool => /^(exec_command|write_stdin|shell)/.test(tool)) ?? null, hostsMcpServerStarted: await started() > startedBefore,
      declared: request?.declared ?? null, sandboxAtStart: record?.settings?.applied?.sandbox ?? null });
    console.log(JSON.stringify(results.at(-1)));
  }
} finally {
  await host.stop();
  model.close();
  model.closeAllConnections();
  await writeFile(out, JSON.stringify(results, null, 2) + '\n');
  await sleep(1500);
  for (const path of [folder, home]) await rm(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(error => console.log(error.message));
}
process.exit(0);
