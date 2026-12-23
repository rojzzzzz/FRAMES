// Token cost of a Claude Code board launch, the way lk-14.mjs measured it, with the approved tools variable too.
// node lk-21.mjs <worktree> <port> <out.json> '<variants json>' [repeat]
// variants: { name: { allow: ["Tool",...] | undefined (the worktree's own list), extraDeny: ["Tool",...] } }
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const [worktree, portText, out, variantsText, repeatText] = process.argv.slice(2);
const variants = JSON.parse(variantsText), repeat = Number(repeatText ?? 1), port = Number(portText);
if (port === 49990) throw new Error('not the human host');
const folder = await mkdtemp(join(tmpdir(), 'frames-lk21-measure-'));
await mkdir(join(folder, '.frames'), { recursive: true });
await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': { enabled: true } } }));
const source = await readFile(join(worktree, 'src', 'server', 'claude-code.ts'), 'utf8');
const names = constant => source.match(new RegExp(`const ${constant} = \\[([\\s\\S]*?)\\];`))[1].match(/'([A-Za-z]+)'/g).map(s => s.slice(1, -1));
const list = names('UNUSED_TOOLS'), web = names('WEB_TOOLS');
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
    const deny = [...list, ...(v.extraDeny ?? [])].join(',');
    const allow = (v.allow ?? ['mcp__frames', ...web]).join(',');
    const args = ['--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', '--session-id', randomUUID(),
      '--strict-mcp-config', '--setting-sources', 'project,local', '--mcp-config', JSON.stringify({ mcpServers: { frames } }),
      '--allowedTools', allow, '--disallowedTools', deny, '--settings', JSON.stringify({ disableBundledSkills: true }), '--plugin-dir', plugin, '--append-system-prompt', 'You are a board agent.'];
    const r = await new Promise(resolve => { const c = spawn('claude', args, { cwd: folder, env: process.env, shell: false, windowsHide: true }); let o = '', e = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d); c.on('close', () => resolve({ o, e })); c.on('error', er => resolve({ o: '', e: String(er) })); c.stdin.end('reply with just: ok'); });
    const ev = r.o.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } });
    const init = ev.find(e => e.subtype === 'init'), res = ev.find(e => e.type === 'result');
    if (!res?.usage) throw new Error(`${name} did not finish: ${r.e.slice(0, 300)}`);
    const u = res.usage;
    const run = results[name] ??= { allowed: allow, denied: deny, totals: [], tools: init.tools.filter(t => !t.startsWith('mcp__')).sort(), boardTools: init.tools.filter(t => t.startsWith('mcp__frames__')).length, skills: init.skills };
    run.totals.push(u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens);
  }));
} finally {
  spawnSync('taskkill', ['/PID', String(host.pid), '/T', '/F'], { windowsHide: true });
  await sleep(1500);
  await writeFile(out, JSON.stringify({ claude: spawnSync('claude', ['--version'], { encoding: 'utf8', shell: true }).stdout.trim(), prompt: 'reply with just: ok', total: 'input + cache read + cache write', whole: results }, null, 1) + '\n');
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(() => {});
}
for (const [k, v] of Object.entries(results)) console.log(k, v.totals.join(' / '), 'tools', v.tools.join(' '), 'board', v.boardTools, 'skills', v.skills.length);
