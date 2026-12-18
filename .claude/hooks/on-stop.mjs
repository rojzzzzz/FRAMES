// Stop hook: Claude may stop only once scripts/check.sh passes. Exit 2 sends the failure back to Claude; any other exit would end the session with an error.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

let input;
try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
if (typeof input !== 'object' || input === null) process.exit(0);
const session = String(input.session_id ?? '');
const run = (cwd, args, env = {}) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } }).stdout?.trim() ?? '';
const branchOf = root => run(root, ['branch', '--show-current']);

// From PowerShell or cmd, the first bash on PATH is often WSL's; Git for Windows keeps its own three folders above git-core.
const gitBash = resolve(run(process.cwd(), ['--exec-path']) || '.', '..', '..', '..', 'bin', 'bash.exe');
const bash = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';

// Agents work in worktrees, so check the repository the session is in now. A session that sits on main and edits
// worktrees by path is checked in each worktree its transcript names.
function roots() {
  const here = run(input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), ['rev-parse', '--show-toplevel']);
  if (!here) return [];
  if (branchOf(here) !== 'main') return [here];
  let transcript = '';
  try { transcript = readFileSync(input.transcript_path, 'utf8').replaceAll('\\\\', '/').replaceAll('\\', '/').toLowerCase(); } catch { return []; }
  return run(here, ['worktree', 'list', '--porcelain']).split(/\r?\n/)
    .filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))
    .filter(path => resolve(path) !== resolve(here) && transcript.includes(path.replaceAll('\\', '/').toLowerCase()));
}

function check(root) {
  const git = (args, env) => run(root, args, env);
  // Work happens on branches; main is only ever pulled.
  if (!existsSync(join(root, 'scripts', 'check.sh')) || git(['branch', '--show-current']) === 'main') return;
  const gitDir = git(['rev-parse', '--absolute-git-dir']);
  const stateFile = join(gitDir, 'frames-stop-hook.json');
  let state = {};
  try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
  const failures = state.session === session ? state.failures ?? 0 : 0;
  const save = next => writeFileSync(stateFile, JSON.stringify({ ...state, session, ...next }));

  // The working tree as a git tree hash, in a private index; agents edit the Kanvas board all the time, and it needs no checks.
  const index = { GIT_INDEX_FILE: join(gitDir, 'frames-stop-hook.index') };
  git(['read-tree', 'HEAD'], index);
  git(['add', '-A', '--', '.', ':!kanvas.json', ':!kanvas-files'], index);
  const fingerprint = git(['write-tree'], index);
  if (fingerprint && fingerprint === state.passed) return;

  const result = spawnSync(bash, ['scripts/check.sh'], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.status === null) return `scripts/check.sh could not run in ${root}: ${result.error?.message ?? result.signal ?? 'no exit code'}. Run it yourself before merging.`;
  if (result.status === 0) {
    save({ failures: 0, passed: fingerprint });
  } else if (failures + 1 >= 3) {
    // A check Claude cannot fix must not keep the session going forever; CI still runs it before merging.
    save({ failures: 0 });
    return 'scripts/check.sh still fails after 3 tries. Run it yourself before merging.';
  } else {
    save({ failures: failures + 1 });
    const output = `${result.stdout}${result.stderr}`;
    console.error(`scripts/check.sh failed in ${root}. Fix it before stopping. Last lines:\n${output.trimEnd().split(/\r?\n/).slice(-60).join('\n')}`);
    process.exitCode = 2;
  }
}

const warnings = roots().map(check).filter(Boolean);
if (warnings.length > 0) console.log(JSON.stringify({ systemMessage: warnings.join('\n') }));
