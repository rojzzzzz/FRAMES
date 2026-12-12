import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frames-edit-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const folder of ['src', 'tests', 'scripts']) mkdirSync(join(root, folder));
  copyFileSync('scripts/edit-check.mjs', join(root, 'scripts/edit-check.mjs'));
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', strict: true, skipLibCheck: true, noEmit: true,
  }, include: ['src', 'tests'] }));
  writeFileSync(join(root, 'vitest.config.mjs'), 'export default { test: { include: ["tests/*.test.ts"] } };');
  writeFileSync(join(root, 'src/value.ts'), 'export const value: number = 1;');
  writeFileSync(join(root, 'tests/value.test.ts'), 'import { it, expect } from "vitest"; import { value } from "../src/value"; it("value", () => expect(value).toBe(1));');
  const run = (file = 'src/value.ts') => spawnSync(process.execPath, [join(root, 'scripts/edit-check.mjs')], {
    cwd: root, input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: resolve(root, file) } }),
    encoding: 'utf8', timeout: 30000,
  });
  return { root, run };
}

test('type errors reach the agent on stderr with exit code 2', t => {
  const { root, run } = fixture(t);
  writeFileSync(join(root, 'src/value.ts'), 'export const value: number = "wrong";');
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Type 'string' is not assignable to type 'number'/);
  assert.equal(result.stdout, '');
});

test('passing edits stay quiet, including a warm incremental run', t => {
  const { run } = fixture(t);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '');
  }
});

test('related assertion failures reach the agent even when types pass', t => {
  const { root, run } = fixture(t);
  writeFileSync(join(root, 'src/value.ts'), 'export const value: number = 2;');
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /related tests failed/);
  assert.match(result.stderr, /expected 2 to be 1/);
  assert.equal(result.stdout, '');
});

test('non-TS files and paths outside src and tests are no-ops even with broken types', t => {
  const { root, run } = fixture(t);
  writeFileSync(join(root, 'src/value.ts'), 'export const value: number = "wrong";');
  for (const file of ['src/readme.md', 'scripts/tool.ts', '../outside.ts', 'src/../../outside.ts']) {
    const result = run(file);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '');
  }
});

test('a hung check exits with code 2 and stops descendant processes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'frames-edit-timeout-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'node_modules/typescript/bin'), { recursive: true });
  copyFileSync('scripts/edit-check.mjs', join(root, 'scripts/edit-check.mjs'));
  const marker = join(root, 'orphan.txt');
  const startedMarker = join(root, 'started.txt');
  const descendant = `require('node:fs').writeFileSync(${JSON.stringify(startedMarker)}, 'started'); setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'still running'), 21500);`;
  writeFileSync(join(root, 'node_modules/typescript/bin/tsc'),
    `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {stdio:'ignore'}); setInterval(() => {}, 1000);`);
  const started = performance.now();
  const result = spawnSync(process.execPath, [join(root, 'scripts/edit-check.mjs')], {
    cwd: root, input: JSON.stringify({ tool_input: { file_path: join(root, 'src/value.ts') } }), encoding: 'utf8', timeout: 25000,
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /edit checks timed out after 20 seconds/);
  assert.equal(result.stdout, '');
  assert.ok(performance.now() - started < 24000, 'the deadline must stop the child process');
  assert.equal(existsSync(startedMarker), true, 'the descendant must have started before the deadline');
  await delay(2500);
  assert.equal(existsSync(marker), false, 'the timed out check must not leave a running descendant');
});
