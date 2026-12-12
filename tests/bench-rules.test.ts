import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { access } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { cleanup, project } from './helpers';

test('the bench rejects an unknown rules mode before creating a scenario or starting an agent', async () => {
  const folder = await project('Bench rules ');
  const out = join(folder, 'results');
  try {
    await expect(promisify(execFile)(process.execPath, ['docs/reviews/rs-01/bench.mjs', out, 'unknown-scenario'], {
      env: { ...process.env, BENCH_RULES: 'typo' }, timeout: 10_000,
    })).rejects.toMatchObject({ stderr: expect.stringContaining('BENCH_RULES must be message or system') });
    await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally { await cleanup(folder); }
});
