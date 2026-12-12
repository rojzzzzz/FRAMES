import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const deadline = Date.now() + 20000;
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const file = input.tool_input?.file_path;
  if (typeof file === 'string') {
    const local = relative(root, resolve(root, file)).replaceAll('\\', '/');
    if (!isAbsolute(local) && /^(src|tests)\/.*\.[cm]?tsx?$/.test(local)) {
      mkdirSync(resolve(root, '.scratch'), { recursive: true });
      const commands = [
        ['typecheck', 'node_modules/typescript/bin/tsc', '--noEmit', '--incremental', '--tsBuildInfoFile', '.scratch/edit-check.tsbuildinfo', '--pretty', 'false'],
        ['related tests', 'node_modules/vitest/vitest.mjs', 'related', local, '--run', '--passWithNoTests', '--maxWorkers=2', '--pool=threads'],
      ];
      for (const [label, ...args] of commands) {
        const result = spawnSync(process.execPath, args, {
          cwd: root, encoding: 'utf8', windowsHide: true, timeout: Math.max(1, deadline - Date.now()), maxBuffer: 4 * 1024 * 1024,
        });
        if (result.status !== 0) {
          throw new Error(`${label} failed${result.error?.code === 'ETIMEDOUT' ? ': edit checks timed out after 20 seconds' : ''}\n${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`);
        }
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
