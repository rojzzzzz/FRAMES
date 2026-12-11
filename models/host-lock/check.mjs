import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const spec = fileURLToPath(new URL('./host-lock.qnt', import.meta.url));
const cli = fileURLToPath(new URL('../../node_modules/@informalsystems/quint/dist/src/cli.js', import.meta.url));
function check(file, extra = []) {
  return spawnSync(process.execPath, [cli, 'test', file, '--backend=typescript', '--max-samples=1', ...extra], { encoding: 'utf8' });
}
const baseline = check(spec);
process.stdout.write(baseline.stdout ?? '');
process.stderr.write(baseline.stderr ?? '');
if (baseline.error || baseline.status !== 0) throw new Error('Host-lock model failed', { cause: baseline.error });

const folder = mkdtempSync(join(tmpdir(), 'frames-host-lock-'));
try {
  const source = readFileSync(spec, 'utf8');
  const guard = 's.guard == 0 // MUTATION: require the OS guard';
  if (source.split(guard).length !== 2) throw new Error('Expected exactly one guard mutation site');
  const mutant = join(folder, 'host-lock.qnt');
  writeFileSync(mutant, source.replace(guard, 'true // MUTATION: guard removed'));
  const result = check(mutant, ['--match=singleHostTest']);
  if (result.error || result.status !== 1 || !result.stdout.includes('singleHostTest failed')) {
    throw new Error(`Guard mutation must fail singleHostTest:\n${result.stdout}\n${result.stderr}`, { cause: result.error });
  }
  console.log('Guard removed: singleHostTest failed as expected.');
} finally {
  rmSync(folder, { recursive: true, force: true });
}
