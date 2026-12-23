// Token cost of a Claude Code board launch, as lk-claude-launch-breakdown.md measured it.
// node measure.mjs <worktree> <port> <out.json> '<variants json>' [repeat]
// variants: { name: { deny: ["Tool",...] | undefined (the worktree's own list), extraDeny: [...], env: {...}, prompt?: "..." } }
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const [worktree, portText, out, variantsText, repeatText] = process.argv.slice(2);
const variants = JSON.parse(variantsText), repeat = Number(repeatText ?? 1), port = Number(portText);
if (port === 49990) throw new Error('not the human host');
const folder = await mkdtemp(join(tmpdir(), 'frames-lk14-measure-'));
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': { enabled: true } } }));
const source = await readFile(join(worktree, 'src', 'server', 'claude-code.ts'), 'utf8');
const list = source.match(/const UNUSED_TOOLS = \[([\s\S]*?)\];/)[1].match(/'([A-Za-z]+)'/g).map(s => s.slice(1, -1));
const host = spawn(process.execPath, [join(worktree, 'bin', 'frames.mjs'), folder, '--no-open', '--local', '--port', String(port)], { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = {};
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/board`)).ok) break; } catch {} await sleep(500); }
  await sleep(1500);
  const frames = { command: process.execPath, args: [join(worktree, 'bin', 'frames.mjs'), 'mcp', '--project', folder, '--name', 'Claude Code'], alwaysLoad: true };
  const plugin = join(folder, '.frames', 'guides');
  const jobs = [];
  for (const [name, v] of Object.entries(variants)) for (let n = 0; n < repeat; n++) jobs.push([name, v]);
  await Promise.all(jobs.map(async ([name, v]) => {
    const deny = [...(v.deny ?? list), ...(v.extraDeny ?? [])].join(',');
    const args = ['--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', '--session-id', randomUUID(),
      '--strict-mcp-config', '--setting-sources', 'project,local', '--mcp-config', JSON.stringify({ mcpServers: { frames } }),
      '--allowedTools', 'mcp__frames', '--disallowedTools', deny, '--settings', JSON.stringify({ disableBundledSkills: true }), '--plugin-dir', plugin, '--append-system-prompt', 'You are a board agent.'];
    const r = await new Promise(resolve => { const c = spawn(v.bin ?? 'claude', args, { cwd: folder, env: { ...process.env, ...(v.env ?? {}) }, shell: false, windowsHide: true }); let o = '', e = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d); c.on('close', () => resolve({ o, e })); c.on('error', er => resolve({ o: '', e: String(er) })); c.stdin.end(v.prompt ?? 'reply with just: ok'); });
    const ev = r.o.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } });
    const init = ev.find(e => e.subtype === 'init'), res = ev.find(e => e.type === 'result');
    const u = res?.usage ?? {};
    const used = ev.filter(e => e.type === 'assistant').flatMap(e => e.message.content).filter(c => c.type === 'tool_use').map(c => c.name);
    (results[name] ??= []).push({ total: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), usage: u, result: res?.result, permission_denials: res?.permission_denials, denied: deny, tools: init?.tools, skills: init?.skills, agents: init?.agents, used, err: r.e.slice(0, 300) });
  }));
} finally {
  spawnSync('taskkill', ['/PID', String(host.pid), '/T', '/F'], { windowsHide: true });
  await sleep(1500);
  await writeFile(out, JSON.stringify({ claude: spawnSync('claude', ['--version'], { encoding: 'utf8', shell: true }).stdout.trim(), worktree, list, results }, null, 1));
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(() => {});
}
for (const [k, v] of Object.entries(results)) console.log(k, v.map(x => x.total).join(' / '), 'tools', v[0].tools?.length, 'skills', v[0].skills?.length, v[0].err);
