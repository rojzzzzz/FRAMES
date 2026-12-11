import { it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { windowsProcessStartedAt } from '../src/server/windows-process';

it.skipIf(process.platform !== 'win32')('reads a real Windows process creation time in epoch milliseconds', async () => {
  const before = Date.now();
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const exited = once(child, 'exit');
  try {
    await once(child, 'spawn');
    const after = Date.now();
    const startedAt = await windowsProcessStartedAt(child.pid!);
    // Windows creation time is floored to whole milliseconds, so allow clock rounding.
    expect(startedAt).toBeGreaterThanOrEqual(before - 5);
    expect(startedAt).toBeLessThanOrEqual(after);
  } finally {
    child.kill();
    await exited;
  }
});
