// Runs the smoke tests against the real, signed-in agent CLIs, through the same adapters the host uses.
// Usage: npm run test:live [claude] [codex]   (no names: both). Needs `npm run build` first; this script builds when dist is missing.
// Each agent answers a discussion turn and then recalls its reply in the next turn of the same session.
// Exit code 1 when any agent fails, so the nightly workflow turns red.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const rootPath = decodeURIComponent(root.pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (!existsSync(new URL('dist/server/claude-code.js', root))) {
  const build = spawnSync('npm run build', { cwd: rootPath, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
const load = async name => import(pathToFileURL(join(rootPath, 'dist', 'server', name)).href);
const { claudeCodeAgent } = await load('claude-code.js');
const { codexAgent } = await load('codex.js');

const agents = { claude: ['Claude Code', claudeCodeAgent], codex: ['Codex', codexAgent] };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(agents);
const unknown = wanted.filter(name => !(name in agents));
if (unknown.length) { console.error(`Unknown agent: ${unknown.join(', ')}. Choose claude or codex.`); process.exit(2); }

const context = { requestId: 'live', taskId: 'live', call: () => { throw new Error('Unexpected board tool call.'); } };
let failures = 0;
for (const key of wanted) {
  const [name, create] = agents[key];
  const folder = await mkdtemp(join(tmpdir(), `frames-live-${key}-`));
  try {
    const session = await create(folder).open({ boardId: 'live', agentId: key, name });
    for (const scenario of ['discussion', 'resume']) {
      const started = Date.now();
      const outcome = await session.run({ scenario }, context);
      const ok = outcome.status === 'completed';
      if (!ok) failures++;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${scenario} (${Math.round((Date.now() - started) / 1000)}s): ${outcome.explanation}${'code' in outcome ? ` [${outcome.code}]` : ''}`);
      if (!ok) break;
    }
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : error}`);
  } finally { await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
process.exit(failures ? 1 : 0);
