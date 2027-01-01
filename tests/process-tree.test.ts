import { expect, it } from 'vitest';
import { killProcessTree } from '../scripts/process-tree.ts';

const refused = () => Object.assign(new Error('The operation attempted is not supported.'), { code: 1 });

it('treats a refused taskkill as success once the process is gone', async () => {
  let alive = true;
  await killProcessTree({
    taskkill: async () => { alive = false; throw refused(); },
    isAlive: () => alive,
    forceKill: () => { throw new Error('should not be needed'); },
  });
});

it('retries a refused taskkill until the process exits', async () => {
  let attempts = 0, alive = true;
  await killProcessTree({
    taskkill: async () => { if (++attempts < 3) throw refused(); alive = false; },
    isAlive: () => alive,
    forceKill: () => { throw new Error('should not be needed'); },
  });
  expect(attempts).toBe(3);
});

it('falls back to a direct kill when taskkill keeps refusing', async () => {
  let alive = true, forced = 0;
  await killProcessTree({
    taskkill: async () => { throw refused(); },
    isAlive: () => alive,
    forceKill: () => { forced++; alive = false; },
    attempts: 2,
  });
  expect(forced).toBe(1);
});

it('fails only when the process cannot be stopped at all', async () => {
  await expect(killProcessTree({
    taskkill: async () => { throw refused(); },
    isAlive: () => true,
    forceKill: () => {},
    attempts: 2,
    exitTimeout: 50,
  })).rejects.toThrow(/still running/);
});
