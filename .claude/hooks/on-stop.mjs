// Stop hook: Claude may stop only once scripts/check.sh passes. Exit 2 sends the failure back to Claude; any other exit would end the session with an error.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const session = String(input.session_id ?? '');
const run = (cwd, args, env = {}) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } }).stdout?.trim() ?? '';
// Agents work in worktrees, so check the repository the session is in now, not the one it started in.
const root = run(input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), ['rev-parse', '--show-toplevel']);
const git = (args, env) => run(root, args, env);

// Work happens on branches; main is only ever pulled.
if (!root || !existsSync(join(root, 'scripts', 'check.sh')) || git(['branch', '--show-current']) === 'main') process.exit(0);

const gitDir = git(['rev-parse', '--absolute-git-dir']);
const stateFile = join(gitDir, 'frames-stop-hook.json');
const read = () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')); } catch { return {}; } };
const state = read();
const failures = state.session === session ? state.failures ?? 0 : 0;
const save = next => writeFileSync(stateFile, JSON.stringify({ ...state, session, ...next }));

// The working tree as a git tree hash, in a private index; agents edit the Kanvas board all the time, and it needs no checks.
const index = { GIT_INDEX_FILE: join(gitDir, 'frames-stop-hook.index') };
git(['read-tree', 'HEAD'], index);
git(['add', '-A', '--', '.', ':!kanvas.json', ':!kanvas-files'], index);
const fingerprint = git(['write-tree'], index);
if (fingerprint && fingerprint === state.passed) process.exit(0);

const check = spawnSync('bash', ['scripts/check.sh'], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
if (check.status === 0) {
  save({ failures: 0, passed: fingerprint });
} else if (failures + 1 >= 3) {
  // A check Claude cannot fix must not keep the session going forever; CI still runs it before merging.
  save({ failures: 0 });
  console.log(JSON.stringify({ systemMessage: 'scripts/check.sh still fails after 3 tries. Run it yourself before merging.' }));
} else {
  save({ failures: failures + 1 });
  const output = `${check.stdout ?? ''}${check.stderr ?? ''}${check.error ? `\n${check.error.message}` : ''}`;
  console.error(`scripts/check.sh failed. Fix it before stopping. Last lines:\n${output.trimEnd().split(/\r?\n/).slice(-60).join('\n')}`);
  process.exitCode = 2;
}
