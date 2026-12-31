import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

function guard(file) {
  if (typeof file !== 'string' || !/^codex(?:\.(?:exe|cmd|bat|ps1))?$/i.test(basename(file))) return;
  const message = 'Blocked Codex CLI launch. Inject a test executable.';
  appendFileSync(process.env.FRAMES_TEST_CODEX_REPORT, message + '\n');
  throw new Error(message);
}

// The parent catches this across every async child_process API, even with named ESM imports.
const spawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function (options) {
  guard(options.file);
  return spawn.call(this, options);
};
for (const method of ['spawnSync', 'execFileSync']) {
  const start = childProcess[method];
  childProcess[method] = function (file, ...args) {
    guard(file);
    return start(file, ...args);
  };
}
syncBuiltinESMExports();
