import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('checks the edit hook through Node stdin integration tests', () => {
  const result = spawnSync(process.execPath, ['--test', 'tests/edit-check.node.mjs'], {
    encoding: 'utf8', timeout: 90000,
  });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 100000);
