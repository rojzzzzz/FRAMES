// Whether a board mention offers Codex web search, without spending any Codex usage: a real FRAMES host launches the real Codex CLI
// against a fake model on this PC, with a throwaway CODEX_HOME whose config turns web search off and whose API key is made up.
// node lk-21-codex.mjs <worktree, built> [model]
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
const [worktree, model] = process.argv.slice(2), port = 48723, modelPort = 48724, url = `http://127.0.0.1:${port}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let offered;
const fake = createServer((request, response) => {
  // Codex tries a WebSocket first; this status sends it to plain HTTP.
  if (request.method === 'GET') { response.writeHead(426); response.end(); return; }
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const raw = Buffer.concat(chunks);
    const sent = JSON.parse((request.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw).toString('utf8'));
    // Newer models get their tools as an input item, with web search inside the code tool's description as `web__run`.
    const tools = JSON.stringify(sent.tools ?? sent.input.find(item => item.type === 'additional_tools')?.tools ?? []);
    offered ??= { model: sent.model, web: [...new Set(tools.match(/web__run|"type":"web_search","external_web_access":[a-z]+/g) ?? [])] };
    response.writeHead(400, { 'Content-Type': 'application/json' });
    response.end('{"error":{"message":"probe: no model here"}}');
  });
}).listen(modelPort, '127.0.0.1');

const home = await mkdtemp(join(tmpdir(), 'frames-lk21-codex-home-'));
const folder = await mkdtemp(join(tmpdir(), 'frames-lk21-codex-'));
await writeFile(join(home, 'config.toml'), `${model ? `model = "${model}"\n` : ''}openai_base_url = "http://127.0.0.1:${modelPort}/v1"\nweb_search = "disabled"\n`);
await writeFile(join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-fake-probe' }));
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { codex: { enabled: true } } }));
const host = spawn(process.execPath, [join(worktree, 'bin', 'frames.mjs'), folder, '--no-open', '--local', '--port', String(port)],
  { stdio: 'ignore', windowsHide: true, env: { ...process.env, CODEX_HOME: home, OPENAI_API_KEY: 'sk-fake-probe' } });
try {
  let agent;
  for (let i = 0; i < 120 && !agent; i++) {
    await sleep(500);
    try { const body = await (await fetch(`${url}api/board`)).json(); agent = Object.values((body.board ?? body).participants).find(p => p.kind === 'agent'); } catch { /* the host is starting */ }
  }
  if (!agent) throw new Error('Codex did not join.');
  const message = { id: 'ask', text: `@${agent.name} search the web`, mentions: [agent.id], selection: [] };
  await fetch(`${url}api/commands`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message } }] }) });
  for (let i = 0; i < 120 && !offered; i++) await sleep(500);
  console.log(JSON.stringify(offered));
} finally {
  spawnSync('taskkill', ['/PID', String(host.pid), '/T', '/F'], { windowsHide: true });
  fake.close();
  fake.closeAllConnections();
  await sleep(1500);
  for (const path of [folder, home]) await rm(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(error => console.log(error.message));
}
