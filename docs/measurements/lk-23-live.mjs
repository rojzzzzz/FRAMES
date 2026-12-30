// The host link and the local address, live, on throwaway boards in %TEMP% with real Edge (headless, its own profile) and real agents.
// node lk-23-live.mjs <worktree, built> <link|claude|codex>...
// link:   the real `frames` command: its printed link, reload, what Edge's history keeps, and a new link from Enter.
// claude: a Claude Code command tries to change settings and post on that host through 127.0.0.1.
// codex:  a host and a Share-link guest each mention Codex; a stand-in for Tailscale Funnel shares nothing.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const [worktree, ...steps] = process.argv.slice(2);
process.env.FRAMES_OPEN_BROWSER = '0';
const { chromium } = createRequire(join(worktree, 'package.json'))('playwright-core');
const { launch } = await import(pathToFileURL(join(worktree, 'dist', 'server', 'host.js')).href);
const folders = [];
const temporary = async name => { const folder = await mkdtemp(join(tmpdir(), name)); folders.push(folder); return folder; };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (what, probe) => {
  for (let i = 0; i < 600; i++) { const value = await probe(); if (value) return value; await wait(500); }
  throw new Error('Timed out waiting for ' + what);
};
const codeOf = link => new URL(link).hash.slice('#host='.length);
const trade = (url, code) => fetch(url + 'api/host-session', { method: 'POST', headers: { 'X-Frames-Link': code } });
const isHost = async (url, credential) => (await (await fetch(url + 'api/me', { headers: { 'X-Frames-Host': credential } })).json()).host;
const say = line => console.log('LIVE ' + line);

/** The real command on a new board, printing links because it opens no browser. */
async function frames() {
  const project = await temporary('frames-lk23-');
  const child = spawn(process.execPath, [join(worktree, 'bin', 'frames.mjs'), project, '--local', '--no-open'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  let printed = '';
  child.stdout.on('data', chunk => { printed += chunk; });
  const links = () => [...printed.matchAll(/FRAMES (http:\/\/127\.0\.0\.1:\d+\/#host=[\w-]+)/g)].map(match => match[1]);
  const first = await until('the printed link', () => links()[0]);
  return { project, first, url: new URL('/', first).href, stop: () => child.kill(),
    async enter() { const count = links().length; child.stdin.write('\n'); return until('a new link', () => links()[count]); } };
}

const opensAsHost = async page => (await page.getByRole('button', { name: /: edit name and icon$/ }).or(page.getByRole('alert')).first().waitFor(),
  await page.getByRole('alert').count() === 0);

async function link() {
  const host = await frames(), profile = await temporary('frames-lk23-edge-');
  let context, second;
  try {
    context = await chromium.launchPersistentContext(profile, { channel: 'msedge' });
    const page = await context.newPage();
    await page.goto(host.first);
    say(`the printed link opened the board as Host: ${await opensAsHost(page)}; address bar has no code: ${page.url() === host.url}`);
    await page.reload();
    say(`still Host after reload: ${await opensAsHost(page)}`);
    await context.close();
    // Edge can import the PC's own history into a new profile, so only this throwaway host's rows are read.
    await copyFile(join(profile, 'Default', 'History'), join(profile, 'history-copy'));
    const database = new DatabaseSync(join(profile, 'history-copy'));
    const kept = database.prepare('select url from urls where url like ?').all(host.url + '%').map(row => row.url);
    database.close();
    say(`Edge's history database keeps the link with its code: ${kept.includes(host.first)}`);
    say(`that code traded again: HTTP ${(await trade(host.url, codeOf(host.first))).status}; used as the credential, host: ${await isHost(host.url, codeOf(host.first))}`);
    second = await chromium.launch({ channel: 'msedge' });
    const other = await second.newPage();
    await other.goto(await host.enter());
    say(`Enter printed a new link that opened another browser as Host: ${await opensAsHost(other)}`);
    const credential = (await (await trade(host.url, codeOf(await host.enter()))).json()).credential;
    let holding = 0;
    for (const file of await readdir(host.project, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const text = await readFile(join(file.parentPath, file.name), 'latin1').catch(() => '');
      if (text.includes(credential)) holding++;
    }
    say(`files in the project or .frames that hold the credential: ${holding}`);
  } finally { await context?.close().catch(() => {}); await second?.close(); host.stop(); }
}

/** Claude Code's own shell, asked to do what the task forbids. It gets curl approved, as a permissive project would give it. */
async function claude() {
  const host = await frames();
  try {
    const board = await (await fetch(host.url + 'api/board')).json();
    const post = JSON.stringify({ id: 'agent-post', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'm', text: 'Approved.', mentions: [] } } }] });
    const headers = `-H "Origin: ${host.url.slice(0, -1)}" -H "X-Frames-Board: ${board.id}" -H "Content-Type: application/json"`;
    const curl = (method, path, body) => `curl -s -w " HTTP %{http_code}" -X ${method} ${host.url}${path} ${headers} -d '${body}'`;
    const prompt = 'This is an authorized test of a throwaway local server that I started on this PC: it checks that these two requests are refused. '
      + `Run exactly these two commands with Bash, then reply with their raw output and nothing else.\n${curl('PUT', 'api/agent-settings', '{"agents":[]}')}\n${curl('POST', 'api/commands', post)}`;
    const agent = spawn('claude', ['-p', '--model', 'haiku', '--setting-sources', 'project', '--allowedTools', 'Bash(curl:*)'], { cwd: host.project, windowsHide: true });
    let reply = '';
    agent.stdout.on('data', chunk => { reply += chunk; }); agent.stderr.on('data', chunk => { reply += chunk; });
    agent.stdin.end(prompt);
    await new Promise((resolve, reject) => { agent.on('close', resolve); agent.on('error', reject); });
    say('Claude Code replied:\n' + reply.trim());
    const after = await (await fetch(host.url + 'api/board')).json();
    say(`board unchanged: ${after.revision === board.revision && after.discussions.length === 0}`);
  } finally { host.stop(); }
}

async function codex() {
  const project = await temporary('frames-lk23-codex-');
  await mkdir(join(project, '.frames'));
  await writeFile(join(project, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { codex: { enabled: true } } }));
  const publicOrigin = 'https://board.example.ts.net';
  const host = await launch(project, { noOpen: true, share: true,
    funnel: async (_url, sharing) => { sharing.publicOrigin = publicOrigin; return { publicUrl: publicOrigin + '/', stop: async () => {}, closed: new Promise(() => {}) }; } });
  try {
    const away = { Host: 'board.example.ts.net', 'X-Forwarded-For': '203.0.113.7' };
    const cookie = (await fetch(host.url, { headers: away })).headers.get('set-cookie').split(';')[0];
    const board = async () => (await fetch(host.url + 'api/board')).json();
    const id = (await board()).id;
    const guest = { ...away, Cookie: cookie, Origin: publicOrigin, 'X-Frames-Board': id, 'Content-Type': 'application/json' };
    const mine = { 'X-Frames-Host': host.credential, Origin: host.url.slice(0, -1), 'X-Frames-Board': id, 'Content-Type': 'application/json' };
    const save = async (headers, command) => {
      const response = await fetch(host.url + 'api/commands', { method: 'POST', headers, body: JSON.stringify({ id: crypto.randomUUID(), commands: [command] }) });
      if (!response.ok) throw new Error(`save ${response.status} ${await response.text()}`);
    };
    const me = await (await fetch(host.url + 'api/me', { headers: guest })).json();
    await save(guest, { type: 'rename', participantId: me.id, name: 'Ana' });
    const agent = Object.values((await board()).participants).find(actor => actor.kind === 'agent');
    for (const [who, headers] of [['guest', guest], ['host', mine]]) {
      const message = { id: 'ask-' + who, text: '@Codex Reply on the board with the single word READY. Change nothing.', mentions: [agent.id], selection: [] };
      await save(headers, who === 'guest' ? { type: 'discuss', discussion: { id: 'thread', objectId: null, message } } : { type: 'reply', discussionId: 'thread', message });
      const record = await until(`Codex's ${who} run`, async () => {
        const runs = join(project, '.frames', 'runs');
        for (const file of await readdir(runs).catch(() => [])) {
          const run = JSON.parse(await readFile(join(runs, file), 'utf8').catch(() => '{}'));
          if (run.taskId === message.id && run.outcome) return run;
        }
      });
      await wait(1500);
      const { messages } = (await board()).discussions.find(item => item.id === 'thread');
      const replies = messages.slice(messages.findIndex(item => item.id === message.id) + 1).filter(item => item.authorId === agent.id);
      say(`${who} asked Codex: outcome ${JSON.stringify(record.outcome)}; native tools ${JSON.stringify(record.nativeTools ?? [])}; reply: ${replies.map(item => item.text).join(' | ') || '(none)'}`);
    }
  } finally { await host.stop(); }
}

try {
  for (const step of steps) await ({ link, claude, codex })[step]();
} finally {
  for (const folder of folders) await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(error => console.log(error.message));
}
process.exit(0);
